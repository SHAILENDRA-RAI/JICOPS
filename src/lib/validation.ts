export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function authErrorMessage(message: string) {
  if (/rate|limit|too many/i.test(message)) {
    return "Too many attempts. Please wait and try again.";
  }

  if (/expired/i.test(message)) {
    return "That link has expired. Request a new one.";
  }

  if (/invalid|token/i.test(message)) {
    return "The authentication link or credentials are invalid.";
  }

  return message;
}
