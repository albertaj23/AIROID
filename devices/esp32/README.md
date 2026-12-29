# ESP32 sample (a light)

A compile-only sample: `nexus_light/nxu.c` is the protocol (mbedTLS), and `nexus_light.ino` is
Wi-Fi, commands and the LED.

**Status: not yet built for an ESP32, and not run on hardware.** No Arduino CLI, PlatformIO or
ESP-IDF was available when it was written. `nxu.c` was compiled on a desktop against stand-ins for
the mbedTLS calls and matched `test-vectors.json`; the sketch has not been compiled at all.

## Provisioning

1. On the hub, as an admin, use "Add a real device". Copy the device id, key and address shown
   there (the key is shown once).
2. `cp nexus_light/secrets.example.h nexus_light/secrets.h` and fill it in. `secrets.h` is
   git-ignored. For a relay, also define `NXU_HUB_ID`.
3. Build and flash. The serial monitor (115200 baud) prints `connected`.

## Build

Arduino CLI:

```sh
arduino-cli core install esp32:esp32
arduino-cli compile --fqbn esp32:esp32:esp32 nexus_light
arduino-cli upload --fqbn esp32:esp32:esp32 -p <port> nexus_light
```

PlatformIO: `pio run`, then `pio run -t upload`.

The LED is on GPIO 2; change `LED_PIN` in the sketch for your board.

## mbedTLS configuration

ChaCha20-Poly1305 is off by default in some ESP-IDF configurations. If the build stops with
"Enable ChaCha20-Poly1305" or has undefined `mbedtls_chachapoly_*` symbols, the prebuilt Arduino
libraries lack it: build with ESP-IDF (Arduino as a component) and set
`CONFIG_MBEDTLS_CHACHA20_C=y`, `CONFIG_MBEDTLS_POLY1305_C=y` and `CONFIG_MBEDTLS_CHACHAPOLY_C=y`.
HKDF is built from HMAC here, so `CONFIG_MBEDTLS_HKDF_C` is not needed.

For anything beyond a bench test, enable flash encryption and secure boot so that the key cannot be
read out of the device.
