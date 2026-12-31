# Local Relay Guide

This guide shows how to run the relay on a computer in your own network, such as a laptop in the classroom. Use it when the network blocks the public relays, or when you do not want to depend on them.

For a relay on a public server, see [Your Own Relay](../relay/README.md). It also explains every setting and what a relay can and cannot see.

## Which Setup You Need

| You want to | Setup |
|---|---|
| Show the board on the instructor's laptop, without phones | No relay. The app and the board talk directly in the same browser |
| Try a relay on one computer | [Quick trial](#quick-trial-on-one-computer), 5 minutes |
| Connect phones and other computers in the room | [Relay for the room](#relay-for-the-room). Set it up some days before the event |

A local relay replaces only the relay. Every device still needs the internet to open the app from https://leader-board.molnar.ai.

## Quick Trial on One Computer

You need Docker, a copy of this repository, and Chrome or Edge. Phones cannot use this relay.

1. In the main folder of the repository, start the relay:

   ```bash
   docker run --rm -d --name lb-relay -p 127.0.0.1:9001:9001 \
     -v "$PWD/relay/mosquitto.conf:/mosquitto/config/mosquitto.conf:ro" \
     -v "$PWD/relay/acl:/mosquitto/config/acl:ro" eclipse-mosquitto:2
   ```

2. In the instructor app, create an event for the trial. On the **Event** tab under **Relays**, replace the addresses with `ws://127.0.0.1:9001/mqtt`.
3. Choose **Test**. If the browser asks for access to your local network or to apps on this device, allow it and choose **Test** again.
4. When the result says "works", choose **Save Relays**.

   <img src="img/relay-works.png" width="640" alt="The Relays form with the address ws://127.0.0.1:9001/mqtt and the result: 127.0.0.1 works, 22 ms">

5. When you are done, stop the relay:

   ```bash
   docker stop lb-relay
   ```

## Relay for the Room

### What you need

- A computer that stays on during the event, with Docker Compose and a copy of this repository. It can be the instructor's laptop.
- A network on which the devices can reach each other. Many guest and campus networks prevent this. Ask your IT department, or bring your own router with internet access.
- A domain whose DNS records you can change. Browsers accept only relays with a trusted certificate, and phones refuse self-signed ones. The certificate needs a real name, even though the relay is not reachable from the internet.

The examples use the name `relay.example.org` and the address `192.168.1.50`. Replace both with your own.

### 1. Give the computer a fixed address

Find its address in the local network:

```bash
ipconfig getifaddr en0    # Mac; en0 is usually Wi-Fi
hostname -I               # Linux
```

In the router, reserve this address for the computer. Otherwise it can change, and the phones will not find the relay.

### 2. Point a name to it

At your DNS provider, add an **A** record from `relay.example.org` to `192.168.1.50`. A private address in public DNS is fine: the name works only inside your network. After a few minutes, check it from the network of the event:

```bash
nslookup relay.example.org
```

Some routers drop answers that contain private addresses. If you get no address here but do get one on another network, add an exception for the name in the router. The setting is often called "DNS rebind protection".

### 3. Get a certificate

Let's Encrypt can check a DNS record instead of connecting to your computer, so this also works for a private address. Keep the files outside the repository:

```bash
mkdir -p ~/lb-relay/letsencrypt ~/lb-relay/certs
docker run -it --rm -v ~/lb-relay/letsencrypt:/etc/letsencrypt \
  certbot/certbot certonly --manual --preferred-challenges dns -d relay.example.org
```

Certbot shows a value for a **TXT** record named `_acme-challenge.relay.example.org`. Add the record, wait a few minutes until it is visible, and only then press Enter. You can check it with `nslookup -type=TXT _acme-challenge.relay.example.org`.

Then copy the certificate to the folder that the relay uses. On Linux, put `sudo` in front of `cp`.

```bash
cp -L ~/lb-relay/letsencrypt/live/relay.example.org/*.pem ~/lb-relay/certs/
```

Never share or commit `privkey.pem`.

This certificate does not renew itself. It is valid for 90 days, or 64 days if issued from February 10, 2027. Repeat this step before an event if it is about to expire, then run `docker compose restart nginx` in the `relay` folder. If you use the relay often, a [DNS plugin for Certbot](https://eff-certbot.readthedocs.io/en/stable/using.html#dns-plugins) can add the TXT record for you.

### 4. Start the relay

```bash
cd relay
cp .env.example .env
```

Change these two lines in `.env`, with the full path to your folder:

```
RELAY_HOST=relay.example.org
CERT_DIR=/Users/you/lb-relay/certs
```

If another program already uses port 443, also set `RELAY_PORT=8443`. The address in the app is then `wss://relay.example.org:8443/mqtt`.

```bash
docker compose up -d
docker compose ps         # both services become "healthy"
```

If the computer's firewall asks, allow incoming connections.

### 5. Check it from a phone

Connect a phone to the Wi-Fi of the event and open `https://relay.example.org/healthz` in its browser (with `:8443` after the name if you changed the port). It must show or download the text `ok` without a certificate warning. Do not continue until this works.

### 6. Use it in the app

1. In the instructor app, open your event. On the **Event** tab under **Relays**, enter `wss://relay.example.org/mqtt` on the first line.
2. Decide whether to keep a public relay on the second line. It is a second path if the local relay fails. Without it, no messages go through a public relay.
3. Choose **Test**. If the browser asks for access to the local network, allow it and choose **Test** again.
4. Choose **Save Relays**.

<img src="img/relay-room.png" width="640" alt="The Relays form with wss://relay.example.org/mqtt on the first line and a public relay on the second">

Do this before you add assistants or share the view-only code, because the codes contain the relay addresses.

### 7. Prepare the assistants

Phones must be on the same network as the relay, not on mobile data. Chrome asks each user for access to the local network, and the phone cannot reach the relay until they allow it. Tell your assistants to expect this question.

Other browsers may ask differently or not at all. Before the event, try the whole path with an iPhone and an Android phone: scan the code, enter the PIN and check off a task.

## On the Day

1. Keep the relay computer plugged in and awake. If it sleeps, the relay stops.
2. Make sure that it is on the right network and still has the reserved address.
3. Run `docker compose ps` in the `relay` folder, then **Test** in the app.

To stop the relay after the event, run `docker compose down` in the `relay` folder. The relay stores no messages, so there is nothing to clean up.

## If Something Goes Wrong

If the app cannot reach the relay, **Test** says "no answer":

<img src="img/relay-no-answer.png" width="640" alt="The Relays form with the result: relay.example.org, no answer">

| You see | Likely cause and what to do |
|---|---|
| **Test** says "no answer", but `/healthz` works in the same browser | The browser blocks access to the local network. Open the site settings next to the address bar, allow local network access, reload the page and test again. Also check that the address ends in `/mqtt` |
| `/healthz` works on the relay computer but not on a phone | The phone is on another network or on mobile data, the network keeps devices apart, or a firewall blocks the port |
| The name is not found | The DNS record is missing, or the router drops private addresses. See step 2 |
| Certificate warning | The certificate has expired, or its name differs from the address you entered. See step 3 |
| The app gets "no answer" from your own copy of the site | Set `ALLOWED_ORIGIN` in `.env` to the address of that copy, without a slash at the end, and run `docker compose up -d` |
| `port is already allocated` or `address already in use` | Another program uses the port. Set `RELAY_PORT=8443` |
| nginx keeps restarting | Run `docker compose logs nginx`. Usually `CERT_DIR` is wrong, or `fullchain.pem` or `privkey.pem` is missing |
| It worked yesterday | The computer has a new address. Compare it with the DNS record |

If you cannot fix the relay in time, choose **Use Defaults** and **Save Relays** to return to the public relays. Assistants and displays then need to scan the code again, unless a public relay was already in your list.
