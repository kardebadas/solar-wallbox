# Solar Wallbox

**Charge your electric car with your own sunshine.** A free, self-hosted app that sets the charging
current of an OCPP 1.6J wallbox from what your solar panels, house and battery are doing.

<p align="center">
  <img src="docs/flow.svg" width="960" alt="Animation: energy flows from the sun to the panels, then to the house, the battery and the car; the grid fills in when needed">
</p>

## What it is, and why

Solar Wallbox runs on a small server at home (Docker), reads your inverter or meter over MQTT or
HTTP, and tells the wallbox how much current the car may take, every 30 seconds.

It exists because the author's [evcc](https://evcc.io) trial licence ran out. So he built an
alternative that is free and open (MIT) for everyone who wants to charge a car with their own solar
power. It is an **independent project, not affiliated with evcc** or with any wallbox or inverter
manufacturer.

**Status: early.** A first test on a real wallbox (Wallbox Pulsar Max, firmware 6.14) found
problems, fixed since; the fixes are tested against a simulated house and a fake wallbox only.
See [Known limits](#known-limits).

## Features

- Three modes: **Off**, **Smart** and **Fast**.
- Smart mode follows the solar surplus and learns at which hours your house really has it.
- A live energy view of panels, grid, house, battery (optional) and car.
- Solar forecast for today and tomorrow, with a choice of three free weather providers (no key).
- Battery projection: how long the house battery lasts, or how long until it is full.
- Optional grid charging window that guarantees a current at set hours, sun or not.
- Grid import limit and minimum house battery level.
- 12 months of history and charging sessions (SQLite), and a simulator for a day of charging.
- Everything is set in the web UI: no configuration file needed.
- Installs on a phone as an app (PWA).

Built for a single-phase 230 V house with a hybrid inverter and battery, with no export to the grid.

## Screenshots

All screenshots show made-up demo data.

### On the desktop

**Now**: the energy flow, the charger and what Smart mode decided.

![The Now screen on a desktop](docs/desktop-now.png)

**Forecast**: production, battery level and house use until the end of tomorrow.

![The Forecast screen on a desktop](docs/desktop-forecast.png)

**Settings**: here, the choice of weather provider.

![The weather forecast settings on a desktop](docs/desktop-settings.png)

### On the phone

| Now | Forecast | Settings |
|:---:|:---:|:---:|
| <img src="docs/phone-now.png" width="260" alt="The Now screen on a phone"> | <img src="docs/phone-forecast.png" width="260" alt="The Forecast screen on a phone"> | <img src="docs/phone-settings.png" width="260" alt="The list of settings on a phone"> |

## Quick start (Docker)

```sh
git clone https://github.com/kardebadas/solar-wallbox.git
cd solar-wallbox
docker compose up -d --build
```

Open `http://<server>:7070`. No `.env` file is needed. Then, in **Settings**:

1. *Data source*: where to read your panels, grid and battery.
2. *Location*: coordinates and time zone. A new Docker installation runs in UTC: the page offers
   the zone of your browser, press **Save** to keep it.
3. *Charger*: copy the OCPP address into the wallbox.
4. *Solar panels* and *Battery*: for the forecast.

If the weather never shows up (`weather: ... timeout` in the logs) and the server's network
has an MTU below 1500 (VPN, tunnel), give the Docker network the same MTU:

```yaml
# docker-compose.override.yml
networks:
  default:
    driver_opts:
      com.docker.network.driver.mtu: "1280"
```

### Try it without hardware

`DEMO=1` simulates panels, battery and house (the data goes to a separate database):

```sh
DEMO=1 docker compose up -d --build
```

Without Docker (Node 24 or newer):

```sh
npm ci && npm run build
DEMO=1 npm start
# in another terminal: a fake wallbox with the car plugged in
node tools/fake-wallbox.ts ws://localhost:8887
```

The simulated panels follow sunrise and sunset at the configured coordinates (or 07:00 to
19:00 without them), so there is no production at night.

## Connect the wallbox

In the charger's app or admin page (**Settings** → *Charger* shows the address to type):

1. Enable OCPP 1.6J.
2. Server URL: `ws://<server-address>:8887/`
3. Identity (*Charge Point ID*): your choice; most chargers append it to the URL. If you set a
   station id in **Settings**, use the same value.
4. No password.

With OCPP enabled, the charger waits for authorisation from this server. To go back to
normal operation, disable OCPP on the charger.

## Connect your data source

In **Settings** → *Data source*, pick the type, the address and one topic (MQTT) or path
(HTTP) for each value; **Test** shows what is read before you save.

| Value | Sign expected |
|---|---|
| Panel production, W | Positive (below zero reads as 0) |
| Grid, W | Positive = importing |
| Battery, W (optional) | Negative = charging |
| Battery charge (optional) | 0 to 100 |

A *scale* multiplies the number (1000 for a source in kW) and *invert* flips its sign. An
unmapped battery value reads 0: no battery. Without a battery charge the minimum battery level
is ignored.

- **MQTT:** the payload is the number, or JSON with the number at a dot path such as
  `meters.0.power`. Retained messages received on subscribing are ignored (they can be hours
  old), so publish continuously. An optional status topic with payload `offline` forgets all
  readings. With only `MQTT_URL` set on the first start, the topics are `solar/pv_power`,
  `/grid_power`, `/battery_power`, `/battery_soc` and `/status`.
- **HTTP:** the URL is polled every 2 to 60 s (timeout 5 s, no redirects, 1 MB at most). A user
  name gives basic authentication; a password without a user name is sent as a bearer token.

After 90 s without one of the mapped values the readings count as stale. The password is stored
in the database and never shown; it is dropped when the type, address or user name changes.

## How Smart mode works

| Situation | Smart mode |
|---|---|
| Night (before sunrise or after sunset) | Does not charge (except in the grid charging window) |
| Outside the learned surplus hours | Does not charge (except in the grid charging window) |
| Inside them, little or no sun | **Always charges at the minimum (6 A, about 1.4 kW)**, even if the energy comes from the battery or the grid |
| No learned hours | Waits for enough surplus; a running charge stops after 10 minutes without it |
| Daytime, with surplus | The current follows the surplus up and down, up to the maximum |
| Battery full (the panels are curtailed) | Goes up 1 A at a time, looking for sun that cannot be measured |
| No recent inverter readings | Never more than the minimum (Fast mode too); Smart does not charge when there are no learned hours |
| Battery below the reserve (optional, off by default) | Does not charge until it recovers to 3 % above the reserve |

- **The car has priority over the house battery:** power that would charge the battery counts
  as surplus.
- **Fast mode:** maximum current, day or night. Without recent readings it stays at the
  minimum, because the grid limit cannot be checked. Unplugging the car from the wallbox
  switches back to **Smart** (a lost connection or a server restart does not count).
- **Off mode:** never charges, even with the car plugged in.
- While readings arrive, every mode respects a grid import limit: above it the current goes down or
  stops.
- After each change, the current is only recalculated once the readings reflect that change
  (at least 15 s).
- Sunrise and sunset are computed by the app from your coordinates, so night is known even when
  the weather provider is down or blocked. Without coordinates, "daytime" means the panels produce
  more than 50 W.

### It learns the surplus hours

Smart mode does not start the car just because the sun is up. From the last days it learns when
there really was surplus, and charges on its own only in those hours.

- **Days used:** the last *N* days before today with data (at least 28 of the 36 quarter hours
  from 08:00 to 17:00), looking back 60 days at most. *N* is **Settings** → *Smart mode* → *Days
  Smart mode learns from*: 1, 3 or 7 (default 7; the API takes 1 to 14 as `surplusLookbackDays`).
- **Surplus:** a quarter hour has it when panels minus house (without the car) give at least the
  minimum current, or when the battery is full (98 %) and the panels (300 W or more) cover the
  house, because without export the inverter then holds the panels back. A day's surplus runs from
  the first two such quarter hours in a row to the last two.
- **Hours:** the median start and end of the days that had surplus, when at least a third of the
  days did. The **Now** tab says which hours were learned, and **Forecast** → *Solar by day* shows
  each of those days.
- **Not learned** (new installation, too few days with surplus, or days so different that the
  hours do not overlap): Smart waits until it measures enough surplus and stops after 10 minutes
  without it.

The hours are worked out once a day and when these settings change. The grid charging window can
charge outside them; **Off**, the minimum battery level, the grid import limit and night still come
first.

### Grid charging window

In **Settings** → *Smart mode* → *Grid charging window*, switch it on and set the hours (they may run past
midnight) and the guaranteed current. In **Smart** mode the car then gets at least that current
inside the window, day or night, and more if the sun gives it. **Off**, the minimum battery level
and the grid import limit still come first, and without recent inverter readings the current
stays at the minimum. The app only sets the charger's current: at night a hybrid inverter may
feed the car from the house battery first, so set a minimum battery level to protect it.

## Weather forecast providers

**Settings** → *Weather forecast*. All three are free and need no key; if one is blocked where you
live or goes away, choose another. The app never switches by itself. The page shows when the last
forecast was fetched and why the last try failed. A failing provider keeps the last forecast and
is tried again after 10 minutes. Each provider has its own terms of use (Open-Meteo's free
service, for example, is for non-commercial use).

| Provider | What it gives | Needs |
|---|---|---|
| [Open-Meteo](https://open-meteo.com) (default) | Radiation on your panels, clouds, temperature | Nothing |
| [MET Norway](https://api.met.no) | Clouds and temperature; the radiation is an **estimate** from the sun's position and the cloud cover | Your email or website, sent only to MET Norway, as their [terms](https://api.met.no/doc/TermsOfService) require |
| [Forecast.Solar](https://forecast.solar) | Panel power for today and tomorrow; no temperature or clouds; system efficiency is not applied | The panel peak power. 12 requests an hour per internet address; some places are not covered |

With MET Norway, "Forecast today" is empty when the app was started after the early hours: that
provider only forecasts from the current hour on.

## Your installation, forecast and battery estimate

Fill in **Settings** → *Solar panels* and *Battery*. Until the panel power and the battery capacity are
set, the app asks for them and shows no estimate.

| Setting | Default | |
|---|---|---|
| Panel peak power (kWp) | 0 (not set) | All panels together |
| Panel tilt (degrees) | 30 | 0 is flat, 90 is vertical |
| Panel direction (degrees) | 0 | 0 = south, -90 = east, 90 = west |
| System efficiency (%) | 80 | Losses in wiring, heat and inverter |
| Inverter maximum (kW) | 0 (no limit) | Caps the forecast |
| Battery capacity (kWh) | 0 (not set) | Usable capacity of all batteries |
| Minimum battery level (%) | 0 | In Smart mode the car stops below it; the estimates treat it as empty |

- **Forecast:** the radiation on panels with that tilt and direction, turned into power with the
  peak power and efficiency (Forecast.Solar gives the power itself). It is shown beside what was
  actually produced. Nothing is exported, so with a full battery the real production can be well
  below the forecast.
- **Battery:** how long it lasts at the current draw and at the average of the last 15 minutes,
  or how long until full, and a projection to the end of tomorrow. The expected house use of each
  hour is its average over the last 7 days; the car is not part of the projection.

## Install on a phone

The web UI is a PWA. **Chrome only installs it over HTTPS** (or on `localhost`), so put a reverse
proxy or tunnel with a certificate in front of it; `http://<server>:7070` can be used in the
browser but not installed. Add the public name to the allowed host names (**Settings** →
*Security*), set a password there or authenticate at the proxy, then open the address on the phone
and choose **Install app** (or **Add to Home screen**). The installed app still needs the server
for live values.

## Migrating from evcc

- A wallbox talks to one OCPP server: point it at this one and stop evcc from controlling it.
- evcc uses ports 7070 and 8887 by default, like this app. To run both on one machine, set
  `UI_PORT` and `OCPP_PORT` to free ports.
- Set up the data source in **Settings** → *Data source*.

### Bring the history over

The image includes a tool that copies evcc's 15-minute history (kept 12 months here) into this
app's database, so the hours are known from the first day. It only adds quarter hours that have
nothing recorded, and can be run again. Work on a **copy** of `evcc.db`, taken with evcc stopped,
in a folder of its own that the container (user id 1000) can write to:

```sh
mkdir evcc-copy && cp /path/to/evcc.db* evcc-copy/
chmod -R a+rwX evcc-copy
docker compose run --rm -v "$PWD/evcc-copy:/evcc" solar-wallbox node tools/import-evcc.ts /evcc/evcc.db
docker compose restart
```

Without Docker: `node tools/import-evcc.ts /path/to/copy/evcc.db` (`DATA_DIR` as for the server).

## Configuration

Everything is set in the web UI and takes effect without a restart: data source, charger,
currents, panels, battery, location and time zone, password and allowed host names.

No `.env` file is needed. The variables below (see [.env.example](.env.example)) are only
**seeds**: on the first start where nothing is stored yet they are saved, and from then on
only Settings counts.

| Variable | Without it | Seeds |
|---|---|---|
| `MQTT_URL` | No data source | Broker, e.g. `mqtt://user:password@broker.lan:1883` |
| `MQTT_PREFIX` | `solar` | Topic prefix |
| `TZ` | The zone of the machine (UTC in Docker) | Time zone: the days and hours of the history |
| `LATITUDE`, `LONGITUDE` | Not set | Location |
| `STATION_ID` | Any charger | Accept only this charger |
| `ID_TAG` | `solar-wallbox` | Tag used to start a session (20 characters at most) |
| `UI_PASSWORD` | No password | Web password |
| `ALLOWED_HOSTS` | None | Other names the UI is reached by, comma separated |

These are deployment options, read on every start:

| Variable | Default | |
|---|---|---|
| `DEMO` | — | `1` = simulated meters |
| `OCPP_PORT` | `8887` | OCPP port |
| `OCPP_PUBLIC_PORT` | `OCPP_PORT` | Port the wallbox dials, if a proxy changes it (Docker sets it) |
| `UI_PORT` | `7070` | Web UI port with Docker |
| `HTTP_PORT` | `7070` | Web UI port without Docker |
| `DATA_DIR` | `./data` (`/data` in Docker) | SQLite database |

Minimum and maximum current, voltage and grid limit start at 6 A, 31 A, 230 V and 10,350 W.

The UI accepts requests by IP address, `localhost`, `*.local` and `*.lan`. For any other
name (including a bare name such as `server`), add it to the allowed host names. A list that
would refuse the address you are using is not accepted.

**Forgotten password:** remove it, without a restart, with

```sh
docker compose exec solar-wallbox node tools/reset-password.ts
```

`GET /api/health` needs no password; the Docker health check uses it.

## Security and safety

- **This switches a load of several kW.** Electrical protection (breaker, RCD, cable size)
  is the job of the installation, not of this program. Before connecting, set the **maximum
  current** and the **grid limit** to what your circuit can take.
- **Anyone who can open the app can control charging and point the data source at another
  address**, so set a password (**Settings** → *Security*) unless something in front already
  protects it.
- **There is no authentication by default.** Do not expose the ports to the Internet. The OCPP
  port has no password or TLS: anyone on the network can pose as the charger. A station id
  helps, but it is not a protection.
- The password is stored hashed (scrypt) and sent as HTTP Basic, so use HTTPS in front of the app
  outside your own network. Wrong passwords are not rate limited.
- Requests under a host name the app does not know are refused (against DNS rebinding).
- The server itself only calls your data source and the weather provider you chose; the provider
  gets your coordinates (and the panel angles and power where it needs them).
- When the server is stopped (`docker compose stop`), the wallbox gets 0 A before the
  connection closes.

## Tested with

A **Wallbox Pulsar Max** charger and an **NGEN STAR-H1-6.0-E** hybrid inverter with NGEN solar
panels and batteries. Other equipment that speaks OCPP 1.6J, MQTT or JSON over HTTP can be connected,
but has not been tested. Product names belong to their owners.

## Known limits

- **The fixes for the real wallbox have not yet been verified on it** (see below).
- Seen on a Wallbox Pulsar Max, firmware 6.14:
  - A 0 A limit is accepted but the car keeps drawing about 6 A. After about a minute the
    server stops the transaction and, if that is not possible or does not help, **soft resets
    the wallbox** (at most once in 10 minutes).
  - The limit takes about 30 s to apply after a remote start: **the car draws 32 A (about
    7 kW) at the start of every session**, whatever the current limit and grid limit say.
  - After a long time without a server it first replays old offline readings, for many
    minutes. They are ignored: until the queue is empty the power is estimated from the current
    offered (shown as *estimated*) and the session energy reads 0.
- When the server is stopped, the 0 A it sends may not be obeyed by such a wallbox, and there
  is no time left to reset it.
- If the server dies suddenly (power cut, `kill -9`, network down), the wallbox keeps the
  last limit it received.
- One charger, single phase. No three-phase, tariffs, export, OCPP 2.0 or user accounts.
- In the simulation, the daylight saving change days are an hour off, and there are no
  conversion losses or charge taper near 100 %.
- A "recorded" day replays the measured production, which was already curtailed when the
  battery was full.

## Development

```sh
npm ci
npm run check            # types, lint, duplication and tests
DEMO=1 npm run dev:server
npm run dev:web          # web UI in development mode, against the server on port 7070
```

TypeScript on Node 24 (run directly, no build step for the server), React and Vite for the web
UI, SQLite for storage. The design and interfaces are in [docs/SPEC.md](docs/SPEC.md).

## Licence

[MIT](LICENSE). Free to use, change and share. An independent project, not affiliated with evcc,
other charging products, or wallbox or inverter manufacturers. This software controls a car
charger: use it at your own risk.

## Author and contact

Created by Bruno Tavares ([thavas.org](https://thavas.org)). Questions and feedback:
[support@thavas.org](mailto:support@thavas.org).
