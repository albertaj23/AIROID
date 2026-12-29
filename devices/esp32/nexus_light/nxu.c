#include "nxu.h"

#include <string.h>

#include <mbedtls/chachapoly.h>
#include <mbedtls/md.h>

#if !defined(MBEDTLS_CHACHAPOLY_C)
#error "Enable ChaCha20-Poly1305 in mbedTLS (CONFIG_MBEDTLS_CHACHA20_C, POLY1305_C, CHACHAPOLY_C)"
#endif

#define FIRST_BYTE(type) ((uint8_t)(0x10 | (type)))

static void put_u64(uint8_t *out, uint64_t v) {
  for (int i = 7; i >= 0; i--, v >>= 8) out[i] = (uint8_t)v;
}

static uint64_t get_u64(const uint8_t *in) {
  uint64_t v = 0;
  for (int i = 0; i < 8; i++) v = (v << 8) | in[i];
  return v;
}

static size_t id_length(const char *id) {
  size_t n = 0;
  while (id[n] != '\0') {
    if (n >= 40 || id[n] < 0x21 || id[n] > 0x7e) return 0;
    n++;
  }
  return n;
}

static size_t id_and_random(int type, const char *id, const uint8_t random[32], uint8_t *out) {
  size_t n = id_length(id);
  if (n == 0) return 0;
  out[0] = FIRST_BYTE(type);
  out[1] = (uint8_t)n;
  memcpy(out + 2, id, n);
  memcpy(out + 2 + n, random, 32);
  return 2 + n + 32;
}

size_t nxu_hello(const char *device_id, const uint8_t client_random[32], uint8_t *out) {
  memset(out, 0, NXU_HELLO_BYTES);
  return id_and_random(NXU_HELLO, device_id, client_random, out) ? NXU_HELLO_BYTES : 0;
}

size_t nxu_hello2(const char *device_id, const uint8_t client_random[32], const uint8_t cookie[16],
                  uint8_t *out) {
  size_t n = id_and_random(NXU_HELLO2, device_id, client_random, out);
  if (n == 0) return 0;
  memcpy(out + n, cookie, 16);
  return n + 16;
}

int nxu_packet_type(const uint8_t *packet, size_t len) {
  if (len == 0 || len > NXU_MAX_DATAGRAM || (packet[0] >> 4) != 1) return 0;
  switch (packet[0] & 0x0f) {
    case NXU_COOKIE: return len == 17 ? NXU_COOKIE : 0;
    case NXU_WELCOME: return len == 64 ? NXU_WELCOME : 0;
    case NXU_DATA: return len >= NXU_HEADER_BYTES + NXU_TAG_BYTES ? NXU_DATA : 0;
    case NXU_CLOSE: return len == NXU_HEADER_BYTES + 5 + NXU_TAG_BYTES ? NXU_CLOSE : 0;
    default: return 0;
  }
}

static int hmac(const uint8_t *key, size_t key_len, const uint8_t *data, size_t len,
                uint8_t out[32]) {
  return mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key, key_len, data, len,
                         out);
}

// HKDF-SHA256 (RFC 5869) from HMAC, so CONFIG_MBEDTLS_HKDF_C is not needed. 72 bytes of output.
static int derive(const uint8_t psk[32], const uint8_t salt[64], const char *id, uint8_t okm[72]) {
  uint8_t prk[32], t[32], block[32 + 6 + 40 + 1];
  const size_t id_len = id_length(id);
  size_t have = 0, t_len = 0;
  int rc = hmac(salt, 64, psk, 32, prk);
  for (uint8_t i = 1; rc == 0 && have < 72; i++) {
    size_t n = 0;
    memcpy(block, t, t_len);
    n += t_len;
    memcpy(block + n, "nxu/1 ", 6);
    n += 6;
    memcpy(block + n, id, id_len);
    n += id_len;
    block[n++] = i;
    rc = hmac(prk, 32, block, n, t);
    t_len = 32;
    size_t take = 72 - have < 32 ? 72 - have : 32;
    memcpy(okm + have, t, take);
    have += take;
  }
  return rc;
}

static void make_nonce(const nxu_direction_t *d, uint64_t counter, uint8_t nonce[12]) {
  memcpy(nonce, d->iv_prefix, 4);
  put_u64(nonce + 4, counter);
}

static int aead_open(const nxu_direction_t *d, uint64_t counter, const uint8_t *aad,
                     const uint8_t *sealed, size_t sealed_len, uint8_t *out) {
  uint8_t nonce[12];
  mbedtls_chachapoly_context ctx;
  const size_t n = sealed_len - NXU_TAG_BYTES;
  make_nonce(d, counter, nonce);
  mbedtls_chachapoly_init(&ctx);
  int rc = mbedtls_chachapoly_setkey(&ctx, d->key);
  if (rc == 0) {
    rc = mbedtls_chachapoly_auth_decrypt(&ctx, n, nonce, aad, NXU_HEADER_BYTES, sealed + n, sealed,
                                         out);
  }
  mbedtls_chachapoly_free(&ctx);
  return rc;
}

int nxu_welcome(const uint8_t psk[32], const char *device_id, const uint8_t client_random[32],
                const uint8_t *packet, size_t len, nxu_session_t *session) {
  if (nxu_packet_type(packet, len) != NXU_WELCOME || id_length(device_id) == 0) return -1;
  const uint8_t *server_random = packet + 1, *session_id = packet + 33, *sealed = packet + 41;
  uint8_t salt[64], okm[72], aad[NXU_HEADER_BYTES], plain[7];
  memcpy(salt, client_random, 32);
  memcpy(salt + 32, server_random, 32);
  if (derive(psk, salt, device_id, okm) != 0) return -1;

  nxu_session_t next;
  memset(&next, 0, sizeof next);
  memcpy(next.session_id, session_id, 8);
  memcpy(next.c2s.key, okm, 32);
  memcpy(next.s2c.key, okm + 32, 32);
  memcpy(next.c2s.iv_prefix, okm + 64, 4);
  memcpy(next.s2c.iv_prefix, okm + 68, 4);
  next.send_counter = 1;

  aad[0] = FIRST_BYTE(NXU_WELCOME);
  memcpy(aad + 1, session_id, 8);
  put_u64(aad + 9, 0);
  if (aead_open(&next.s2c, 0, aad, sealed, 7 + NXU_TAG_BYTES, plain) != 0 ||
      memcmp(plain, "welcome", 7) != 0) {
    return -1;
  }
  *session = next;
  return 0;
}

size_t nxu_seal(nxu_session_t *session, int type, const uint8_t *plaintext, size_t len,
                uint8_t *out) {
  if (len > NXU_MAX_PLAINTEXT) return 0;
  const uint64_t counter = session->send_counter++;
  uint8_t nonce[12];
  mbedtls_chachapoly_context ctx;
  out[0] = FIRST_BYTE(type);
  memcpy(out + 1, session->session_id, 8);
  put_u64(out + 9, counter);
  make_nonce(&session->c2s, counter, nonce);
  mbedtls_chachapoly_init(&ctx);
  int rc = mbedtls_chachapoly_setkey(&ctx, session->c2s.key);
  if (rc == 0) {
    rc = mbedtls_chachapoly_encrypt_and_tag(&ctx, len, nonce, out, NXU_HEADER_BYTES, plaintext,
                                            out + NXU_HEADER_BYTES, out + NXU_HEADER_BYTES + len);
  }
  mbedtls_chachapoly_free(&ctx);
  return rc == 0 ? NXU_HEADER_BYTES + len + NXU_TAG_BYTES : 0;
}

int nxu_open(nxu_session_t *session, const uint8_t *packet, size_t len, uint8_t *out,
             size_t *out_len) {
  const int type = nxu_packet_type(packet, len);
  if ((type != NXU_DATA && type != NXU_CLOSE) || memcmp(packet + 1, session->session_id, 8) != 0) {
    return 0;
  }
  const uint64_t counter = get_u64(packet + 9);
  if (counter == 0) return 0;
  if (counter <= session->top) {
    const uint64_t age = session->top - counter;
    if (age >= 64 || ((session->seen >> age) & 1)) return 0;
  }
  if (aead_open(&session->s2c, counter, packet, packet + NXU_HEADER_BYTES, len - NXU_HEADER_BYTES,
                out) != 0) {
    return 0;
  }
  // Commit only after authentication, so forged packets cannot move the window.
  if (counter > session->top) {
    const uint64_t shift = counter - session->top;
    session->seen = shift < 64 ? (session->seen << shift) | 1 : 1;
    session->top = counter;
  } else {
    session->seen |= (uint64_t)1 << (session->top - counter);
  }
  *out_len = len - NXU_HEADER_BYTES - NXU_TAG_BYTES;
  if (type == NXU_CLOSE && (*out_len != 5 || memcmp(out, "close", 5) != 0)) return 0;
  return type;
}

size_t nxu_relay_wrap(const uint8_t hub_id[16], const uint8_t *packet, size_t len, uint8_t *out) {
  memcpy(out, "NXR1", 4);
  out[4] = 0x3; // to-hub
  memcpy(out + 5, hub_id, 16);
  out[21] = 0; // the relay fills in the peer
  memcpy(out + NXU_RELAY_PREFIX, packet, len);
  return NXU_RELAY_PREFIX + len;
}
