// NXU/1, device side (ADR-0013). Depends only on mbedTLS and the C library.
#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { NXU_HELLO = 1, NXU_COOKIE, NXU_HELLO2, NXU_WELCOME, NXU_DATA, NXU_CLOSE };

#define NXU_HELLO_BYTES 96
#define NXU_MAX_PLAINTEXT 1100
#define NXU_HEADER_BYTES 17
#define NXU_TAG_BYTES 16
#define NXU_MAX_PACKET (NXU_HEADER_BYTES + NXU_MAX_PLAINTEXT + NXU_TAG_BYTES)
#define NXU_MAX_DATAGRAM 1200
#define NXU_RELAY_PREFIX 22 // "NXR1", kind, hubId[16], addrLen = 0

typedef struct {
  uint8_t key[32];
  uint8_t iv_prefix[4];
} nxu_direction_t;

typedef struct {
  uint8_t session_id[8];
  nxu_direction_t c2s, s2c;
  uint64_t send_counter;
  uint64_t top;  // highest counter received; 0 = none (DATA starts at 1)
  uint64_t seen; // bit i: counter top - i was accepted
} nxu_session_t;

// The type of a well-sized packet a device can receive, else 0.
int nxu_packet_type(const uint8_t *packet, size_t len);

// `out` needs NXU_HELLO_BYTES. Returns the length, or 0 for a bad device id.
size_t nxu_hello(const char *device_id, const uint8_t client_random[32], uint8_t *out);
size_t nxu_hello2(const char *device_id, const uint8_t client_random[32], const uint8_t cookie[16],
                  uint8_t *out);

// Verifies a WELCOME. Writes `session` and returns 0 only if it authenticates.
int nxu_welcome(const uint8_t psk[32], const char *device_id, const uint8_t client_random[32],
                const uint8_t *packet, size_t len, nxu_session_t *session);

// A DATA or CLOSE packet; `out` needs NXU_MAX_PACKET. Returns the length, or 0 on failure.
size_t nxu_seal(nxu_session_t *session, int type, const uint8_t *plaintext, size_t len,
                uint8_t *out);

// Opens an authentic, fresh DATA or CLOSE packet into `out` (NXU_MAX_DATAGRAM bytes).
// Returns its type, or 0 if it must be dropped.
int nxu_open(nxu_session_t *session, const uint8_t *packet, size_t len, uint8_t *out,
             size_t *out_len);

// A relay `to-hub` envelope around `packet`; `out` needs NXU_RELAY_PREFIX + len.
size_t nxu_relay_wrap(const uint8_t hub_id[16], const uint8_t *packet, size_t len, uint8_t *out);

#ifdef __cplusplus
}
#endif
