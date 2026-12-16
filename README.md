<p align="center"><img src="img/gravix-logo-full.png" alt="GRAVIX" width="520"></p>

# GRAVIX

A black and white gym workout tracker and planner that runs in your browser, on phone or PC.

**Open the app:** https://hippo-designs.github.io/Gravix-Gym/

## Features

- Build workout plans, pick your training days and reorder exercises
- Add your own machines and exercises from your gym
- Over 100 exercises with equipment pictures, plus ready-made plans
- Log sets, reps and weight, with last session's numbers beside every set
- Rest timer after each set, with quick plus and minus 15 seconds
- Workout summary with new personal records
- Strength charts, weekly sets per muscle and a 16-week consistency calendar
- Works offline and can be added to your home screen like an app

## Signing in

GRAVIX is invite only. Each person signs in with their own key and only ever sees their own workouts, synced across all their devices.

- The admin signs in with the admin key and makes friend keys on the **Keys** page.
- Keys can be turned off or deleted at any time.
- Data is stored by a small Cloudflare Worker (`server/worker.js`). Keys are only stored as hashes.

## Add it to your home screen

- **iPhone (Safari):** Share, then Add to Home Screen
- **Android (Chrome):** menu, then Add to Home screen or Install app
- **PC (Chrome or Edge):** the install icon in the address bar
