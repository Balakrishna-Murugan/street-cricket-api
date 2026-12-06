# Street Cricket Scorer - API

Express and TypeScript API backed by MongoDB.

## Local development

Requirements: Node.js, npm, and MongoDB.

1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` to the database you intend to use. Keep credentials in
   this ignored `.env` file or the deployment secret manager; never commit them.
3. Install and start the API:

```powershell
npm ci
npm run dev
```

The API listens on port 5000 by default.

## Build and tests

```powershell
npm run build
npm test -- --runInBand
npm start
```

On Render, configure the web service from `render.yaml`. Add `MONGODB_URI` and
other credentials in Render's environment settings, not in this repository.
