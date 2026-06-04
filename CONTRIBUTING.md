# Contributing

## Setup

```sh
npm install
npm run vendor
npm run ci
```

## Local Extension Load

Open `chrome://extensions`, enable Developer mode, and load this folder unpacked.

## Pull Request Checklist

- `npm run ci` passes.
- No API keys or private Anytype IDs are committed.
- User-facing behavior is documented in `README.md`.
- New core behavior has tests in `test/`.
