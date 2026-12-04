/** Erreur métier renvoyée au client sous la forme {error:{code,message}}. */
export class AppError extends Error {
  constructor(public code: string, message = code, public status = 400) {
    super(message);
  }
}
