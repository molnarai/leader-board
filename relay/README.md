# Your Own Relay

The app sends its messages through a relay (an MQTT broker). The public relays set as the default are free but come without any guarantee. For a class that must not fail, or for a network that blocks them, run this one.

It consists of two containers: Mosquitto, which passes the messages on, and nginx, which provides TLS and limits who can connect.

## What You Need

- A server with Docker Compose that phones and the projector laptop can reach on port 443
- A host name for it, such as `relay.example.org`
- A certificate for that name from a public authority such as Let's Encrypt. Phones refuse self-signed certificates.

## Start

```bash
cd relay
cp .env.example .env      # then edit RELAY_HOST and CERT_DIR
docker compose up -d
curl https://relay.example.org/healthz    # prints "ok"
```

`CERT_DIR` must contain `fullchain.pem` and `privkey.pem`. With Let's Encrypt, copy the files there instead of pointing to `/etc/letsencrypt/live/...`, which contains only links. After each renewal, copy them again and reload nginx:

```bash
docker compose exec nginx nginx -s reload
```

## Use It in the App

1. Open your event in the instructor app and go to **Event**, then **Relays**.
2. Enter `wss://relay.example.org/mqtt`. You can keep a public relay on the next line as a second path.
3. Choose **Test**, then **Save Relays**.

<img src="../docs/img/relay-room.png" width="640" alt="The Relays form with wss://relay.example.org/mqtt on the first line and a public relay on the second">

Do this before you add assistants or share the view-only code, because the codes contain the relay addresses.

If **Test** says "no answer", check that `https://relay.example.org/healthz` prints "ok" on the same device, that the address ends in `/mqtt`, and that `ALLOWED_ORIGIN` is the address of the page you use. For a relay in your own network, see also the [local relay guide](../docs/local-relay-guide.md#if-something-goes-wrong).

<img src="../docs/img/relay-no-answer.png" width="640" alt="The Relays form with the result: relay.example.org, no answer">

## Settings in `.env`

| Name | Meaning |
|---|---|
| `RELAY_HOST` | Host name in the certificate |
| `CERT_DIR` | Folder with the certificate files |
| `RELAY_PORT` | Port on the server, 443 unless you change it |
| `ALLOWED_ORIGIN` | Address of the page that may connect. Change it if you host the app yourself |
| `MAX_CONNECTIONS_PER_IP` | A whole classroom often shares one address, so allow at least one connection per device |

## What It Protects, and What It Does Not

- Messages are encrypted and signed by the app. The relay cannot read them, and it neither stores them nor writes them to its log.
- Only topics below `lb/` are allowed, and messages are limited to 80 KB.
- New connections are limited to 20 per second and address, with bursts of 200.
- There is no login, and the app does not support relay passwords. The check of the page address keeps other websites out, but a program can fake it.
- There is no limit on messages per client, because Mosquitto has no such setting. Someone who connects could slow the relay down. They could not change the board.
- Anyone who connects can see that events are running and how much they send, but not the content.

## Capacity

A test with 200 participants, 10 assistants and 30 tasks against Mosquitto on a laptop used about 10 KB per second. Half of the checks reached the board within 0.6 seconds, and all within 1.1 seconds. You can repeat it on a machine with Docker and Node 22, from the main folder of this repository:

```bash
docker run --rm -d --name lb-load -p 9001:9001 \
  -v "$PWD/relay/mosquitto.conf:/mosquitto/config/mosquitto.conf:ro" \
  -v "$PWD/relay/acl:/mosquitto/config/acl:ro" eclipse-mosquitto:2
node tests/load/load.mjs ws://127.0.0.1:9001/mqtt
docker stop lb-load
```
