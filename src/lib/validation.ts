export function isValidIndianPhone(value: string) {
  return /^[6-9]\d{9}$/.test(value);
}

export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function authErrorMessage(message: string) {
  if (/rate|limit|too many/i.test(message)) return "Too many attempts. Please wait before requesting another code.";
  if (/expired/i.test(message)) return "That code has expired. Request a new OTP.";
  if (/invalid|token/i.test(message)) return "That OTP is invalid. Check the six digits and try again.";
  if (/phone provider is not enabled/i.test(message)) return "Phone login is not enabled in Supabase yet. Mission Control must configure an SMS provider.";
  return message;
}
