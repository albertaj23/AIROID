// Nexus reference light for ESP32 (Arduino core). A sample: see ../README.md.
#include <WiFi.h>
#include <WiFiUdp.h>
#include <cJSON.h>
#include <esp_random.h>
#include <mbedtls/base64.h>

#include "nxu.h"
#include "secrets.h"

#ifndef LED_PIN
#define LED_PIN 2 // the on-board LED of most ESP32 dev kits
#endif

static const char *FIRMWARE = "esp32-ref-0.1.0";
static const char *CAPS =
    "[{\"name\":\"power\",\"type\":\"boolean\",\"writable\":true},"
    "{\"name\":\"brightness\",\"type\":\"integer\",\"writable\":true,\"min\":0,\"max\":100,"
    "\"unit\":\"%\"}]";

static const uint32_t HEARTBEAT_MS = 20000, STATE_MS = 60000, SILENCE_MS = 65000,
                      MAX_BACKOFF_MS = 30000, HELLO_REPEAT_MS = 1000;

struct Command {
  char id[65];
  const char *error; // nullptr: succeeded
};

static WiFiUDP udp;
static uint8_t psk[32];
static nxu_session_t session;
static bool connected = false, handshaking = false, haveCookie = false;
static uint8_t clientRandom[32], cookie[16];
static uint32_t attempts, retryAt, heardAt, beatAt, stateAt, helloAt;
static uint8_t helloRepeats;
static bool power = false;
static int brightness = 80;
static Command recent[32];
static size_t nextRecent = 0;

static uint8_t rx[NXU_MAX_DATAGRAM + 1], plain[NXU_MAX_DATAGRAM + 1], tx[NXU_MAX_PACKET];
#ifdef NXU_HUB_ID
static uint8_t hubId[16], envelope[NXU_RELAY_PREFIX + NXU_MAX_PACKET];
#endif

static bool due(uint32_t at) { return (int32_t)(millis() - at) >= 0; } // wrap-safe

static void applyOutput() { analogWrite(LED_PIN, power ? brightness * 255 / 100 : 0); }

static void transmit(const uint8_t *packet, size_t len) {
  if (len == 0 || !udp.beginPacket(NXU_HOST, NXU_PORT)) return;
#ifdef NXU_HUB_ID
  udp.write(envelope, nxu_relay_wrap(hubId, packet, len, envelope));
#else
  udp.write(packet, len);
#endif
  udp.endPacket();
}

// Takes ownership of `message`.
static void sendJson(cJSON *message) {
  char *text = cJSON_PrintUnformatted(message);
  if (text && connected) {
    transmit(tx, nxu_seal(&session, NXU_DATA, (const uint8_t *)text, strlen(text), tx));
  }
  cJSON_free(text);
  cJSON_Delete(message);
}

static cJSON *message(const char *type) {
  cJSON *m = cJSON_CreateObject();
  cJSON_AddStringToObject(m, "t", type);
  return m;
}

static cJSON *stateObject() {
  cJSON *s = cJSON_CreateObject();
  cJSON_AddBoolToObject(s, "power", power);
  cJSON_AddNumberToObject(s, "brightness", brightness);
  return s;
}

static void sendHello() {
  cJSON *m = message("hello");
  cJSON_AddItemToObject(m, "caps", cJSON_Parse(CAPS));
  cJSON_AddStringToObject(m, "fw", FIRMWARE);
  cJSON_AddItemToObject(m, "state", stateObject());
  sendJson(m);
}

static void sendState() {
  cJSON *m = message("state");
  cJSON_AddItemToObject(m, "s", stateObject());
  sendJson(m);
}

static const char *apply(const char *cap, const cJSON *val) {
  if (strcmp(cap, "power") == 0) {
    if (!cJSON_IsBool(val)) return "expected a boolean";
    power = cJSON_IsTrue(val);
  } else if (strcmp(cap, "brightness") == 0) {
    const double v = cJSON_IsNumber(val) ? val->valuedouble : -1;
    if (v < 0 || v > 100 || v != (int)v) return "expected an integer from 0 to 100";
    brightness = (int)v;
  } else {
    return "unknown capability";
  }
  applyOutput();
  return nullptr;
}

static void handleCommand(const char *json) {
  cJSON *m = cJSON_Parse(json);
  const char *type = cJSON_GetStringValue(cJSON_GetObjectItem(m, "t"));
  const char *id = cJSON_GetStringValue(cJSON_GetObjectItem(m, "id"));
  const char *cap = cJSON_GetStringValue(cJSON_GetObjectItem(m, "cap"));
  const cJSON *val = cJSON_GetObjectItem(m, "val");
  if (type && strcmp(type, "cmd") == 0 && id && cap && val && strncmp(id, "cmd_", 4) == 0 &&
      strlen(id) < sizeof recent[0].id) {
    Command *seen = nullptr;
    for (Command &c : recent) {
      if (strcmp(c.id, id) == 0) seen = &c;
    }
    if (!seen) { // a retransmission is answered again, never applied again
      seen = &recent[nextRecent];
      nextRecent = (nextRecent + 1) % 32;
      strcpy(seen->id, id);
      seen->error = apply(cap, val);
    }
    cJSON *ack = message("ack");
    cJSON_AddStringToObject(ack, "id", id);
    cJSON_AddBoolToObject(ack, "ok", seen->error == nullptr);
    if (seen->error) {
      cJSON_AddStringToObject(ack, "err", seen->error);
    } else {
      cJSON_AddItemToObject(ack, "s", stateObject());
    }
    sendJson(ack);
  }
  cJSON_Delete(m);
}

// Starts a handshake; an existing session stays in use until the new one is ready.
static void startHandshake(uint32_t delayMs) {
  handshaking = true;
  haveCookie = false;
  attempts = 0;
  retryAt = millis() + delayMs;
}

static void handshakeTick() {
  if (!handshaking || !due(retryAt)) return;
  // Odd attempts resend HELLO2 (the hub repeats its WELCOME); even ones start over.
  if (attempts % 2 == 1 && haveCookie) {
    transmit(tx, nxu_hello2(NXU_DEVICE_ID, clientRandom, cookie, tx));
  } else {
    haveCookie = false;
    esp_fill_random(clientRandom, sizeof clientRandom);
    transmit(tx, nxu_hello(NXU_DEVICE_ID, clientRandom, tx));
  }
  uint32_t backoff = 1000u << (attempts < 5 ? attempts : 5);
  if (backoff > MAX_BACKOFF_MS) backoff = MAX_BACKOFF_MS;
  retryAt = millis() + backoff + esp_random() % (backoff / 5);
  attempts++;
}

static void receive() {
  const int size = udp.parsePacket();
  if (size <= 0) return;
  const int len = udp.read(rx, sizeof rx);
  if (len <= 0) return;
  const int type = nxu_packet_type(rx, len);
  if (type == NXU_COOKIE && handshaking) {
    memcpy(cookie, rx + 1, 16);
    haveCookie = true;
    transmit(tx, nxu_hello2(NXU_DEVICE_ID, clientRandom, cookie, tx));
  } else if (type == NXU_WELCOME && handshaking && haveCookie) {
    if (nxu_welcome(psk, NXU_DEVICE_ID, clientRandom, rx, len, &session) != 0) return;
    handshaking = false;
    connected = true;
    heardAt = millis();
    sendHello(); // the hub sends no commands before this
    helloRepeats = 2;
    helloAt = heardAt + HELLO_REPEAT_MS;
    Serial.println("connected");
  } else if (connected) {
    size_t n = 0;
    const int opened = nxu_open(&session, rx, len, plain, &n);
    if (opened == NXU_CLOSE) {
      connected = false;
      startHandshake(1000);
    } else if (opened == NXU_DATA) {
      heardAt = millis();
      plain[n] = '\0';
      handleCommand((const char *)plain);
    }
  }
}

static void fail(const char *why) {
  for (;;) {
    Serial.println(why);
    delay(5000);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  applyOutput();

  // base64url -> base64 with padding, for mbedTLS.
  String key = NXU_DEVICE_KEY;
  key.replace('-', '+');
  key.replace('_', '/');
  while (key.length() % 4) key += '=';
  size_t n = 0;
  if (mbedtls_base64_decode(psk, sizeof psk, &n, (const unsigned char *)key.c_str(),
                            key.length()) != 0 ||
      n != sizeof psk) {
    fail("NXU_DEVICE_KEY in secrets.h is not a 32-byte base64url key");
  }
#ifdef NXU_HUB_ID
  if (strlen(NXU_HUB_ID) != 32) fail("NXU_HUB_ID must be 32 hex characters");
  for (int i = 0; i < 16; i++) {
    const char pair[3] = {NXU_HUB_ID[2 * i], NXU_HUB_ID[2 * i + 1], '\0'};
    hubId[i] = (uint8_t)strtoul(pair, nullptr, 16);
  }
#endif

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(250);
  udp.begin(0);
  startHandshake(0);
  beatAt = millis() + HEARTBEAT_MS;
  stateAt = millis() + STATE_MS;
}

void loop() {
  receive();
  handshakeTick();
  if (connected) {
    if (helloRepeats && due(helloAt)) {
      helloRepeats--;
      helloAt = millis() + 2 * HELLO_REPEAT_MS;
      sendHello();
    }
    if (due(beatAt)) {
      beatAt = millis() + HEARTBEAT_MS;
      sendJson(message("hb"));
    }
    if (due(stateAt)) {
      stateAt = millis() + STATE_MS;
      sendState();
    }
    // Heartbeats may go unanswered, so silence only means: refresh the session.
    if (!handshaking && due(heardAt + SILENCE_MS)) startHandshake(0);
  }
  delay(5);
}
