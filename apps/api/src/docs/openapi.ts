import { z } from 'zod';
import {
  availabilitySchema,
  createBookingSchema,
  loginSchema,
  pushTokenSchema,
  refreshSchema,
  registerSchema,
  reviewSchema,
  ERROR_CODES,
} from '@fixo/shared';

/** Request bodies are generated from the same zod schemas the routes validate with. */
const body = (schema: z.ZodType) => ({
  required: true,
  content: { 'application/json': { schema: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) } },
});

const json = (description: string, example?: unknown) => ({
  description,
  content: { 'application/json': { schema: { type: 'object' }, ...(example ? { example } : {}) } },
});

const err = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const secured = [{ bearerAuth: [] }];

export function buildOpenApi() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Fixo API',
      version: '0.1.0',
      description:
        'Home-service booking API. A Postgres exclusion constraint guarantees no slot is booked twice; ' +
        'payments are confirmed by the signed Razorpay webhook, never by the client.\n\n' +
        'Money is integer paise. Times are UTC ISO strings. Every error has the shape ' +
        '`{ "error": { "code", "message", "details?" } }`.',
    },
    servers: [{ url: '/' }],
    tags: [
      { name: 'Auth' }, { name: 'Catalog' }, { name: 'Bookings' },
      { name: 'Payments' }, { name: 'Provider' }, { name: 'Other' },
    ],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', enum: [...ERROR_CODES] },
                message: { type: 'string' },
                details: {},
              },
            },
          },
        },
      },
    },
    paths: {
      '/auth/register': {
        post: {
          tags: ['Auth'], summary: 'Create a customer or provider account',
          requestBody: body(registerSchema),
          responses: { 201: json('User with access and refresh tokens'), 400: err('Validation error'), 409: err('EMAIL_TAKEN'), 429: err('RATE_LIMITED') },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'], summary: 'Log in', requestBody: body(loginSchema),
          responses: { 200: json('User with access and refresh tokens'), 401: err('Wrong email or password'), 429: err('RATE_LIMITED') },
        },
      },
      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Rotate a refresh token',
          description: 'Each token works once. Presenting a used token revokes the whole chain.',
          requestBody: body(refreshSchema),
          responses: { 200: json('New access and refresh tokens'), 401: err('Invalid, expired or reused token'), 429: err('RATE_LIMITED') },
        },
      },
      '/me': {
        get: { tags: ['Auth'], summary: 'The signed-in user', security: secured, responses: { 200: json('User, plus provider details for providers'), 401: err('UNAUTHORIZED') } },
      },
      '/me/push-token': {
        post: {
          tags: ['Other'], summary: 'Register this device for push notifications', security: secured,
          requestBody: body(pushTokenSchema), responses: { 204: { description: 'Registered' }, 400: err('Not an Expo push token') },
        },
      },
      '/services': {
        get: {
          tags: ['Catalog'], summary: 'List services',
          parameters: [{ name: 'category', in: 'query', schema: { type: 'string' } }],
          responses: { 200: json('Services') },
        },
      },
      '/services/{id}/providers': {
        get: { tags: ['Catalog'], summary: 'Providers offering a service, best rated first', parameters: [idParam], responses: { 200: json('Providers with their own price'), 404: err('NOT_FOUND') } },
      },
      '/providers/{id}/slots': {
        get: {
          tags: ['Catalog'], summary: 'Free start times for one day',
          parameters: [
            idParam,
            { name: 'serviceId', in: 'query', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'date', in: 'query', required: true, description: 'Local (Asia/Kolkata) date, YYYY-MM-DD', schema: { type: 'string', format: 'date' } },
          ],
          responses: { 200: json('Slots as UTC ISO strings'), 400: err('Bad id or date'), 404: err('Provider does not offer the service') },
        },
      },
      '/bookings': {
        post: {
          tags: ['Bookings'], summary: 'Hold a slot and create the payment order', security: secured,
          description:
            'Creates a PENDING_PAYMENT booking that holds the slot for 10 minutes. Overlap is rejected by the ' +
            'database (`SLOT_TAKEN`). Repeating a request with the same `Idempotency-Key` returns the original booking.',
          parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8 } }],
          requestBody: body(createBookingSchema),
          responses: {
            201: json('Booking and Razorpay order'), 200: json('Replay of an earlier identical request'),
            409: err('SLOT_TAKEN, SLOT_UNAVAILABLE or IDEMPOTENCY_CONFLICT'), 502: err('PAYMENT_PROVIDER_ERROR (the hold is released)'),
          },
        },
        get: { tags: ['Bookings'], summary: 'My bookings (customer) or bookings made with me (provider)', security: secured, responses: { 200: json('Bookings') } },
      },
      '/bookings/{id}': {
        get: { tags: ['Bookings'], summary: 'One booking', security: secured, parameters: [idParam], responses: { 200: json('Booking'), 404: err('Missing, or not yours') } },
      },
      '/bookings/{id}/cancel': {
        post: {
          tags: ['Bookings'], summary: 'Customer cancels', security: secured, parameters: [idParam],
          description: 'A paid booking becomes REFUNDED and the payment is refunded; `refundPending` is true if Razorpay could not be reached yet.',
          responses: { 200: json('Booking and refundPending'), 409: err('ILLEGAL_TRANSITION') },
        },
      },
      '/bookings/{id}/complete': {
        post: {
          tags: ['Bookings'], summary: 'Provider marks the job done (only after it starts)', security: secured, parameters: [idParam],
          responses: { 200: json('Booking'), 409: err('ILLEGAL_TRANSITION') },
        },
      },
      '/bookings/{id}/review': {
        post: {
          tags: ['Bookings'], summary: 'Customer reviews a completed booking, once', security: secured, parameters: [idParam],
          requestBody: body(reviewSchema), responses: { 201: json('Review'), 409: err('REVIEW_NOT_ALLOWED') },
        },
      },
      '/payments/verify': {
        post: {
          tags: ['Payments'], summary: 'Check the checkout signature (does not confirm anything)', security: secured,
          description: 'Only the webhook confirms a booking. This returns its current status so the app can update sooner.',
          responses: { 200: json('Verified, with the booking as it is now'), 400: err('INVALID_SIGNATURE') },
        },
      },
      '/payments/webhook': {
        post: {
          tags: ['Payments'], summary: 'Razorpay webhook (signed)',
          description: 'Verified against the raw body with `X-Razorpay-Signature`. Replays are recognised by event id and change nothing.',
          responses: { 200: json('Acknowledged'), 400: err('INVALID_SIGNATURE') },
        },
      },
      '/provider/availability': {
        get: { tags: ['Provider'], summary: 'My weekly availability', security: secured, responses: { 200: json('Rules'), 403: err('FORBIDDEN') } },
        put: {
          tags: ['Provider'], summary: 'Replace my weekly availability', security: secured,
          description: 'Existing bookings are not affected.',
          requestBody: body(availabilitySchema), responses: { 200: json('Rules'), 400: err('Overlapping or invalid rules') },
        },
      },
      '/health': { get: { tags: ['Other'], summary: 'Liveness and database check', responses: { 200: json('ok'), 503: json('Database is down') } } },
    },
  };
}

/** A single page that loads Swagger UI from a CDN and points it at /openapi.json. */
export const DOCS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Fixo API docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>SwaggerUIBundle({ url: '/openapi.json', dom_id: '#ui' });</script>
  </body>
</html>`;
