# AI PPT Generator Backend

This backend provides the first production-style skeleton for:

- Presentation CRUD
- Async generation jobs via BullMQ
- Slide editing
- PPTX export
- Job status tracking

## Prerequisites

- Node.js 20+
- PostgreSQL
- Redis

## Setup

1. Copy `.env.example` to `.env` and set connection strings.
2. Install dependencies:
   - `npm install`
3. Generate Prisma client:
   - `npm run prisma:generate`
4. Run migrations:
   - `npm run prisma:migrate`

## Run

- API server:
  - `npm run dev`
- Worker server:
  - `npm run dev:worker`

## Main API Endpoints

- `POST /api/v1/users`
- `POST /api/v1/presentations`
- `POST /api/v1/presentations/:presentationId/generate`
- `GET /api/v1/presentations/:presentationId`
- `PATCH /api/v1/slides/:slideId`
- `POST /api/v1/presentations/:presentationId/export`
- `GET /api/v1/jobs/:jobId`
- `GET /api/v1/exports/:artifactId/download-url`

## Notes

- AI modules are currently deterministic scaffolds to establish contracts and pipeline flow.
- Replace agent module logic with real LLM calls next without changing API contracts.
