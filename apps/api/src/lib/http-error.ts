/** An error that maps directly to an HTTP response `{ error: { code, message } }`. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const unauthorized = (message = 'Missing or invalid bearer token') =>
  new HttpError(401, 'UNAUTHORIZED', message);

export const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', `${what} not found`);

export const conflict = (code: string, message: string) => new HttpError(409, code, message);

export const unprocessable = (code: string, message: string) => new HttpError(422, code, message);
