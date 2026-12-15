/** Business constants shared by the slots endpoint and booking creation (PLAN.md section 15). */
export const BOOKING_POLICY = {
  tz: 'Asia/Kolkata',
  /** Start times fall every 30 minutes. */
  stepMin: 30,
  /** A booking must start at least this long after "now". */
  minLeadMin: 60,
  /** How far ahead a customer may look or book. */
  maxDaysAhead: 60,
} as const;
