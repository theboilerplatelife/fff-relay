# FFF relay

The server for [Family & Friends Finder](https://getfff.app) (FFF), a free location sharing app for families and friends. It passes end-to-end encrypted messages between the phones in a group and cannot read them.

FFF runs a relay that every group uses unless its owner picks another. This is the same relay, so you can run your own and use it with the FFF app from the App Store or Google Play. The code is published from the repository the app is built from, so the relay and the app share one definition of the protocol.

One thing works differently on a relay you run: it can't wake phones itself, so **FFF's relay wakes them for it**. Your relay can't read the phones' push tokens, and FFF's relay sees a phone's push token and when it was woken, but never your group, its members, or what anyone shared. [How, and how to turn it off](#wake-ups).

## Deploy to Netlify

You need a GitHub account and a Netlify account. Netlify's Free plan should be enough for a family ([what it costs](#what-it-costs)).

### Fork, then import (recommended)

1. Fork this repository on GitHub.
2. In Netlify, choose **Add new site → Import from Git** (it may read **Import an existing project**), connect GitHub and pick your fork.
3. Leave the build settings as they are: `netlify.toml` sets them. Deploy.
4. Give the site the name you want to keep (**Site configuration → Change site name**). Do it now, before anyone joins: [the address can never change](#keep-the-address).

GitHub's **Sync fork** then brings you each update, and Netlify redeploys on its own.

### Or the Deploy to Netlify button

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/theboilerplatelife/fff-relay)

Netlify copies this repository into your GitHub account and deploys it. The copy is not a fork, so updates don't come with one click: you pull them yourself ([Updating](#updating)). Rename the site right away, as in step 4 above.

## Check it

Open `https://<your-site>.netlify.app/v2/health`. It should answer `{"ok":true,"protocol":3}`.

## Use it in FFF

1. In FFF, tap **Create a Group**.
2. Tap **Use my own server** and enter your relay's address, `https://<your-site>.netlify.app`, in **Server address**.
3. Create the group and invite people as usual. Each invite carries the address, so nobody else types it.

The server is chosen when a group is created. A group can't move to another relay later.

## Settings

Set these in Netlify under **Site configuration → Environment variables**, then deploy again (**Deploys → Trigger deploy**) for them to apply.

| Variable             | Default                         | Meaning                                                                                                      |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `FFF_MAX_GROUPS`     | `12`                            | Most groups this relay will host. Beyond it, new groups are refused and existing ones keep working.          |
| `FFF_IDLE_DAYS`      | `90`                            | Days without any member's phone connecting before a group is deleted with everything held for it. `0`: never |
| `FFF_WAKE_FORWARDER` | `https://fff-relay.netlify.app` | Where wake-ups are forwarded ([Wake-ups](#wake-ups)). `off`: none, and alerts can come late                  |

Data is kept in Netlify Blobs, in your site.

## What it costs

A family of four makes very roughly 200,000 to 350,000 requests a month, which should fit in the 300 monthly credits of Netlify's Free plan. Each production deploy uses credits too (15 at the time of writing). Plans and prices change, so check your team's usage page in Netlify after the first few days, and keep `FFF_MAX_GROUPS` modest if others can create groups on your relay.

## Updating

When FFF changes its protocol, a relay must be updated too, or its groups stop working once their phones update.

- **Fork:** on GitHub, open your fork and choose **Sync fork → Update branch**. Netlify redeploys on its own.
- **Button copy:** pull from this repository and push to yours:

  ```bash
  git pull https://github.com/theboilerplatelife/fff-relay.git main
  git push
  ```

Watch this repository on GitHub to hear of updates.

### Keep the address

Never rename the site, and never move the relay to another address. The address is stored on every member's phone and inside every invite link, so a new one cuts every group on the relay off.

## Wake-ups

Place alerts are worked out on each phone, from what it decrypts when it syncs. A phone whose app is closed syncs only now and then, so the relay has it woken when someone it can see reports a new location. A phone that reported from its background location task in the last two minutes is left asleep: it is syncing by itself, about once a minute, and a wake-up would bring it nothing. The app says in such a sync that it is one, and your relay keeps when the last one came with that phone's location. A wake-up carries no name, place or location; it only lets the app sync and raise any alert itself.

Wake-ups go through [Expo's push service](https://docs.expo.dev/push-notifications/sending-notifications/) and the app's own Expo project, which holds the app's Apple and Google credentials. Only that project's access token can send them, and FFF keeps it to its own relay. So a relay you run has FFF's relay send them for it. This is on unless you turn it off:

- A phone with an alert on seals its push token, with whether it is an iPhone or an Android phone and the time, to the public key of FFF's **wake-up forwarder**, which is built into the app. Your relay stores only that sealed token: you can't read it.
- When someone reports a new location, your relay sends `https://fff-relay.netlify.app/v2/forward` the sealed token of each phone to wake (each at most once a minute, and none that reported from the background in the last two), and nothing else. The forwarder opens it and sends the same empty wake-up FFF's relay sends its own phones.
- So for each wake-up, FFF (TBL Studios) sees the phone's push token, the platform, the time, and your relay's network address. It never learns the group, its members, who reported, or any name, place or location. It keeps no token: to wake a phone at most once a minute it keeps a keyed hash of the token for a day, and how many wake-ups it sent each day.
- The forwarder sends at most 20,000 wake-ups a day for all relays together. Past that, phones sync on their own until midnight UTC, as they would without wake-ups. It refuses a token sealed more than 30 days ago, and your relay then forgets it until the phone sends a fresh one, which it does whenever FFF is opened and, with an alert on, from the background at least once a week.

To turn forwarding off, set `FFF_WAKE_FORWARDER` to `off`. Your relay then offers no wake-ups and refuses push tokens. Alerts in its groups arrive when each phone next reports its location on its own, which can be a minute or more late while FFF is closed, and the app says so on its **Places** screen. Everything else works the same.

The relay also reads an access token from `FFF_EXPO_ACCESS_TOKEN`, but a token for any other Expo project can't wake FFF phones, so leave it unset. With one set, the relay sends wake-ups through Expo itself and forwards none.

## What the relay stores

| Stored                                    | Readable by the relay?                                           |
| ----------------------------------------- | ---------------------------------------------------------------- |
| Member list signed by an admin            | Yes — member ids, their public keys, and invite ids and expiries |
| The owner's list of admins, if any        | Yes — member ids only, and nothing about locks                   |
| Admissions signed by invites              | Yes — public keys and ids only                                   |
| Location, route, name, place, photo boxes | No — ciphertext, one copy per recipient                          |
| Push tokens, when wake-ups are on         | No — sealed for FFF's forwarder; none when forwarding is off     |
| The last day a group was used             | Yes — a date and no time, written at most once a day per group   |

Beside these the relay keeps a few times: when a group was made, when each stored box was written, when it last had a phone woken, and the last day a group was used. So it knows when each member's phone last sent something.

A box is at most 20,480 characters, except a settings box (the group's places, names and locks), which may be 65,536 and is kept only from the group's owner and the admins the owner named. A request body is at most 2 MB: the settings of a full group, one box for each of twenty members, with a location and a profile for each.

Each member's latest location box is deleted 24 hours after it was written. A member's route box (where they went over the last day) is handed only to members their latest location box is sealed for, and only for 24 hours after it was written; it is deleted when they replace or remove it, when their location is removed (they paused) or expires, when they leave or are removed, or when the group is deleted. A member's photo box stays until they replace or remove it, leave or are removed, or the group is deleted. A group that no member's phone has connected to for `FFF_IDLE_DAYS` days is deleted with everything held for it. The relay looks for such groups at most once a day, when a phone connects or a new group is asked for.

The relay speaks protocol v2: member lists, lists of admins and admissions are signed with Ed25519 and ML-DSA-65 together, and a member is named by the SHA-256 fingerprint of their keys. Each phone seals what it sends for each other member with a key of their own, exchanged through the relay with X-Wing (X25519 with ML-KEM-768). A request to `/v1`, from an app on protocol v1, is answered `410` with the code `update_required`.

## What you can see, as its operator

The relay can't read anyone's name, picture, places or location, nor the push tokens phones give it to be woken. Like any server, it sees network addresses, when phones connect, how many members a group has and which keys exchange messages, and it reads the member list above. Whoever runs the relay, or takes it over, can tell when each member's phone last sent something. The relay does not log request contents or caller addresses, but Netlify, or whoever hosts it, may keep its own access logs. Keep your Netlify and GitHub accounts safe: whoever controls them controls the relay.

The phones trust no relay, yours included: they check every signature and decrypt only what was sealed for them. [FFF's privacy policy](https://getfff.app/privacy) lists everything any relay and the other services can see.

## Run it on your own server

Requires Node 20.19 or newer.

```bash
npm ci
npm run build
PORT=8787 FFF_DATA_DIR=/var/lib/fff-relay npm start
```

| Variable             | Default                         | Meaning                                                                             |
| -------------------- | ------------------------------- | ----------------------------------------------------------------------------------- |
| `PORT`               | `8787`                          | Port to listen on                                                                   |
| `FFF_DATA_DIR`       | `./fff-relay-data`              | Directory for stored data                                                           |
| `FFF_MAX_GROUPS`     | `100`                           | Most groups this relay will host                                                    |
| `FFF_IDLE_DAYS`      | `90`                            | Days without any member's phone connecting before a group is deleted; `0` for never |
| `FFF_WAKE_FORWARDER` | `https://fff-relay.netlify.app` | Where wake-ups are forwarded; `off` for none                                        |

Run one relay process to a data directory. A group's record is replaced only if it is still the one the request read, and the file store keeps that order inside its own process; two processes on the same directory would not know of each other's writes.

Put it behind HTTPS (a reverse proxy such as Caddy does this automatically). The app refuses plain-HTTP relays except on `localhost`. [Updating](#updating) and [the address](#keep-the-address) matter here just as on Netlify.

## API

All routes are under `/v2`. Apart from `health` and `forward`, every request names its member id (`x-fff-member`) and is signed with that member's Ed25519 key, which the relay finds in the group's member list, or for a new group or a join, in the member list or admission the request brings.

| Route                        | Who     | Purpose                                                                    |
| ---------------------------- | ------- | -------------------------------------------------------------------------- |
| `GET /health`                | anyone  | Confirms this is a relay and its protocol                                  |
| `POST /groups`               | owner   | Create a group from its first signed roster                                |
| `PUT /groups/:id/roster`     | admin   | Replace the roster with a newer one the caller signed                      |
| `POST /groups/:id/join`      | invitee | Present an admission signed by an invite                                   |
| `POST /groups/:id/sync`      | member  | Publish boxes and collect boxes addressed to you                           |
| `PUT /groups/:id/push`       | member  | Set or clear where to wake your phone                                      |
| `POST /forward`              | a relay | Have a phone woken from its sealed push token (FFF's only)                 |
| `POST /groups/:id/photos`    | member  | Set or remove your photo, and fetch the photos you ask for                 |
| `POST /groups/:id/pair-keys` | member  | Send the pair keys you made, and fetch those sent to you                   |
| `POST /groups/:id/trails`    | member  | Set or remove your route of the last day, and fetch the routes you ask for |
| `DELETE /groups/:id`         | owner   | Delete the group and everything stored for it                              |

## Development

```bash
npm ci
npm run build       # relay/dist/server.mjs and relay/dist/netlify-handler.mjs
npm test            # the relay's tests
npm run typecheck
```

- `relay/` is the server: `relay/src/relay.ts` routes requests, `relay/src/entry/` holds the Netlify and Node entry points, and `relay/build.mjs` bundles them.
- `src/domain/` is the protocol the app and the relay share: schemas, signing rules and who may see whom.
- `src/infrastructure/crypto/verify.ts` checks signatures and fingerprints, with the [`@noble`](https://paulmillr.com/noble/) libraries.
- `src/infrastructure/crypto/wake-seal.ts` seals a push token for the wake-up forwarder, as the app does, and opens it, as the forwarder does.
- The rest of `src/infrastructure/` is the app's own crypto and relay client, which only the tests use, to play the phones' part.

## License

[Apache License 2.0](LICENSE). Copyright 2026 TBL Studios; see [NOTICE](NOTICE).

FFF is not affiliated with Netlify, GitHub or Expo. [getfff.app](https://getfff.app) · [Privacy policy](https://getfff.app/privacy)
