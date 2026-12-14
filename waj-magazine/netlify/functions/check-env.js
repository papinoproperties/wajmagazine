// Health check: reports only whether checkout is configured. Never returns key details.
exports.handler = async () => ({
  statusCode: 200,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify({ checkout_ready: !!process.env.STRIPE_SECRET_KEY, purchase_verification_ready: !!process.env.STRIPE_CHECKOUT_READ_KEY }),
});
