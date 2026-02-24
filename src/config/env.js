const REQUIRED_VARS = [
  'MONGODB_URI',
  'GEMINI_API_KEY'
];

export function validateEnv() {
  const missing = REQUIRED_VARS.filter(v => !process.env[v]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}
