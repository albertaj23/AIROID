// Copy to secrets.h (git-ignored) and fill in. Never commit real values.
#pragma once

#define WIFI_SSID "your-wifi-name"
#define WIFI_PASSWORD "your-wifi-password"

// From the hub's "Add a real device" screen.
#define NXU_DEVICE_ID "dev_replace_me"
// The 32-byte device key, base64url (43 characters), exactly as shown once by the hub.
#define NXU_DEVICE_KEY "replace-me"

// The hub (direct) or the relay.
#define NXU_HOST "192.168.1.10"
#define NXU_PORT 5684

// Relay only: uncomment and set the 32 hex character hub id.
// #define NXU_HUB_ID "00000000000000000000000000000000"
