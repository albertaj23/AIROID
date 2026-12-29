# @nexus/relay

The NXR/1 relay of [ADR-0013](../docs/decisions/ADR-0013-udp-device-protocol-and-relay.md), for a
small VPS. A hub at home and its devices both connect out to it; it forwards NXU packets between
them. Devices and hub encrypt end to end, so the relay holds no device keys and reads nothing.

## Threat model

- It sees hubIds, packet sizes, timing and IP addresses. It does not see or log payloads.
- Only a hub holding its hub-relay secret can register, and it can send only to addresses that
  wrote to it in the last 90 s. Hubs cannot reach each other's devices.
- It never answers a sender: nothing is reflected or amplified to a spoofed address.
- Anyone who knows a hubId can send junk towards that hub. Rate limits bound it and the hub
  discards it, but a large enough flood can still disturb service.
- Accepted timestamps are kept in memory. For 60 s after a relay restart, a captured registration
  can be replayed; the real hub takes its address back within 20 s. Nothing can be decrypted.
- Keep the VPS clock synchronised (NTP): registrations more than 60 s off are rejected.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_HUBS` | | `hubIdHex:secretBase64url[,...]` |
| `RELAY_HUBS_FILE` | | file with one `hubId secret` per line, `#` comments |
| `RELAY_HOST` | `0.0.0.0` | bind address (`::` for IPv6) |
| `RELAY_PORT` | `5685` | UDP port |
| `RELAY_STATS_SECONDS` | `60` | interval of the status line, `0` for none |

At least one hub is required, and changes need a restart. Make a hubId and secret with:

```sh
openssl rand -hex 16
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

On the hub set `NEXUS_RELAY_URL=udp://<vps-host>:5685`, `NEXUS_RELAY_HUB_ID` and
`NEXUS_RELAY_SECRET` to the same values.

## Status

One line on stdout per interval with counters (received, forwarded, send errors, drops by reason)
and table sizes. No status port is opened, so the relay listens on nothing but its UDP port.

## Limits

1200-byte datagrams; 100 packets/s (burst 200) per source IP (IPv6 /64), except the registered
hub; 1000 packets/s (burst 4000) per hub and direction; 50 000 devices per hub and 10 000 source
entries, least recently used evicted. Many devices behind one NAT share a source limit.

## Run with Docker

From the repository root:

```sh
docker build -f relay/Dockerfile -t nexus-relay .
docker run -d --name nexus-relay --restart unless-stopped \
  --env-file relay/.env -p 5685:5685/udp nexus-relay
docker logs -f nexus-relay
```

Docker's published ports can hide the real source address on some setups (rootless Docker, the
userland proxy). If the status line shows a single source for many devices, use `--network host`
instead of `-p`.

## Run with systemd

Needs Node 22 or newer on the VPS. Build on any machine with the repository:

```sh
pnpm install --frozen-lockfile
pnpm --filter "@nexus/relay..." build
mkdir -p out/node_modules/@nexus/udp-protocol
cp -R relay/package.json relay/dist out/
cp -R packages/udp-protocol/package.json packages/udp-protocol/dist out/node_modules/@nexus/udp-protocol/
```

Copy `out/` to `/opt/nexus-relay` on the VPS, put the settings in `/etc/nexus-relay.env`
(`chown root:root`, `chmod 600`), and create `/etc/systemd/system/nexus-relay.service`:

```ini
[Unit]
Description=Nexus UDP relay
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=/etc/nexus-relay.env
ExecStart=/usr/bin/node /opt/nexus-relay/dist/main.js
Restart=on-failure
RestartSec=5
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_INET AF_INET6
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now nexus-relay
journalctl -u nexus-relay -f
```

## Firewall

Open only UDP 5685 (plus your own SSH access). For example with ufw:

```sh
sudo ufw allow OpenSSH
sudo ufw allow 5685/udp
sudo ufw enable
```

Check the provider's firewall as well. Nothing else of Nexus is exposed: the hub's HTTP API and web
app stay on the home network.

## Development

```sh
pnpm --filter @nexus/udp-protocol build
pnpm --filter @nexus/relay test
scripts/verify.sh --level merge --scope relay
```
