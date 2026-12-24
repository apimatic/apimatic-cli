import axios from 'axios';
import { ApiError, ProblemDetailsError } from '@apimatic/sdk';
import { format as f } from '../prompts/format.js';
import { discardStreamBody } from '../utils/utils.js';
import { ENGINE_URL_VARIABLE, envInfo } from './env-info.js';

export enum ServiceErrorCode {
  NotFound = 'NOT_FOUND',
  ServerError = 'SERVER_ERROR',
  NetworkError = 'NETWORK_ERROR',
  InvalidResponse = 'INVALID_RESPONSE',
  UnAuthorized = 'UNAUTHORIZED',
  BadRequest = 'BAD_REQUEST',
  Forbidden = 'FORBIDDEN',
  Timeout = 'TIMEOUT'
}

export class ServiceError {
  private static defaultErrorMessage = `An unexpected error occurred, please try again later. If the problem persists, please reach out to our team at ${f.var(
    'support@apimatic.io'
  )}`;

  static readonly NotFound = new ServiceError(ServiceErrorCode.NotFound, 'Resource not found.');
  static readonly ServerError = new ServiceError(ServiceErrorCode.ServerError, this.defaultErrorMessage);
  static readonly NetworkError = new ServiceError(ServiceErrorCode.NetworkError, 'Unable to connect to the server.');
  static readonly InvalidResponse = new ServiceError(ServiceErrorCode.InvalidResponse, this.defaultErrorMessage);
  static readonly UnAuthorized = new ServiceError(ServiceErrorCode.UnAuthorized, 'Unauthorized access.');
  static badRequest(customMessage: string): ServiceError {
    return new ServiceError(ServiceErrorCode.BadRequest, customMessage);
  }
  static forbidden(customMessage: string): ServiceError {
    return new ServiceError(ServiceErrorCode.Forbidden, customMessage);
  }
  static notFound(customMessage: string): ServiceError {
    return new ServiceError(ServiceErrorCode.NotFound, customMessage);
  }
  static timeout(customMessage: string): ServiceError {
    return new ServiceError(ServiceErrorCode.Timeout, customMessage);
  }
  static loginRemedy(): string {
    return ServiceError.signInWording().remedy;
  }
  static unauthorizedWithHint(apiMessage: string | null): ServiceError {
    const message = `${apiMessage ?? 'Authorization has been denied for this request.'} ${ServiceError.loginRemedy()}`;
    return new ServiceError(ServiceErrorCode.UnAuthorized, message);
  }
  static refusedKey(): ServiceError {
    const { refusal, remedy } = ServiceError.signInWording();
    return new ServiceError(ServiceErrorCode.UnAuthorized, `${refusal} ${remedy}`);
  }
  static unrecognizedProfile(): ServiceError {
    if (!envInfo.engineUrl().isSelfHosted()) {
      return ServiceError.InvalidResponse;
    }
    const message =
      `The address in ${ENGINE_URL_VARIABLE} did not answer like a self-hosted engine. ` +
      "Check that it is your engine's address.";
    return new ServiceError(ServiceErrorCode.InvalidResponse, message);
  }

  private static signInWording(): { refusal: string; remedy: string } {
    // Each remedy names the full `auth login` command: most commands take no --auth-key.
    const login = f.cmdAlt('apimatic', 'auth', 'login');
    if (envInfo.engineUrl().isSelfHosted()) {
      return {
        refusal: 'Invalid license token provided.',
        remedy: `Please run ${login} ${f.flag('auth-key', '{license-token}')} to log in with your license token.`
      };
    }
    const withKey = `${login} ${f.flag('auth-key', '{api-key}')} to log in with an auth key.`;
    return { refusal: 'Invalid API key provided.', remedy: `Please run ${login} to log in via browser, or ${withKey}` };
  }

  private constructor(public readonly code: ServiceErrorCode, private readonly defaultMessage: string) {}

  public get errorMessage(): string {
    return this.defaultMessage;
  }
}

// A ProblemDetails body carries a `title` plus a map of field errors; surface
// the title and the first field message.
function mapProblemDetailsError(error: ProblemDetailsError): ServiceError | null {
  // ProblemDetails.title and .errors are optional and result may be absent — guard
  // all three so a sparse body can't crash or render a trailing "- null".
  // TODO: This only picks the first error message, improve it to show all errors.
  const errors = (error.result?.errors ?? {}) as Record<string, string[]>;
  const firstFieldMessage = Object.values(errors)[0]?.[0];
  const title = error.result?.title ?? 'Request failed.';
  const errorMessage = firstFieldMessage ? `${title}\n- ${firstFieldMessage}` : title;
  if (error.statusCode === 400) return ServiceError.badRequest(errorMessage);
  if (error.statusCode === 403) return ServiceError.forbidden(errorMessage);
  return null;
}

// SDK controllers throw typed `ApiError`s (not axios errors). The API reports
// the reason as {"message": "..."} deserialized into `result`.
function mapApiError(error: ApiError): ServiceError {
  if (error instanceof ProblemDetailsError) {
    const serviceError = mapProblemDetailsError(error);
    if (serviceError) return serviceError;
  }
  if (error.statusCode === 401) {
    const apiMessage = (error.result as { message?: string } | undefined)?.message ?? null;
    return ServiceError.unauthorizedWithHint(apiMessage);
  }
  if (error.statusCode === 404) return ServiceError.NotFound;
  return ServiceError.ServerError;
}

interface ProblemDetailsBody {
  title?: string;
  detail?: string;
  errors?: Record<string, string[]>;
}

/**
 * `handleServiceError` reads a ProblemDetails body only off the SDK's typed errors, so on a raw
 * axios call a 400 or 403 would collapse into a generic server error and lose its message.
 * Unlike the SDK path this also falls back to `detail`, which io uses when it sends no `errors`
 * map. Every other status is left to `mapTransportError`.
 */
function mapAxiosProblemDetails(error: unknown): ServiceError | undefined {
  if (!axios.isAxiosError(error)) {
    return undefined;
  }

  const body = error.response?.data as ProblemDetailsBody | undefined;
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }

  const errors = body.errors ?? {};
  const firstMessage = Object.values(errors).flat()[0] ?? body.detail;
  const title = body.title ?? 'Request failed.';
  const message = firstMessage ? `${title}\n- ${firstMessage}` : title;

  if (error.response?.status === 400) {
    return ServiceError.badRequest(message);
  }
  if (error.response?.status === 403) {
    return ServiceError.forbidden(message);
  }
  return undefined;
}

/**
 * `handleServiceError` maps an axios 401 onto the bare `Unauthorized access.`, which leaves the
 * user with nothing to act on — the SDK path names the remedy but the axios path does not.
 */
export function mapTransportError(error: unknown): ServiceError {
  if (axios.isAxiosError(error) && error.response?.status === 401) {
    return ServiceError.unauthorizedWithHint(null);
  }
  return handleServiceError(error);
}

/** For responses whose body is readable JSON; a streamed body can only be mapped by status. */
export function mapRequestError(error: unknown): ServiceError {
  return mapAxiosProblemDetails(error) ?? mapTransportError(error);
}

export function handleServiceError(error: unknown): ServiceError {
  if (error instanceof ApiError) {
    // A `callAsStream` error body would otherwise hang the CLI. Order against
    // `mapApiError` is free: `error.result` is only populated when the SDK
    // drained the body itself, so a live stream and a readable `result` never
    // coexist.
    const serviceError = mapApiError(error);
    discardStreamBody(error.body);
    return serviceError;
  }

  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401) return ServiceError.UnAuthorized;
    if (status === 404) return ServiceError.NotFound;
    if (status === 500) return ServiceError.ServerError;

    if (error.code === 'ECONNABORTED' || error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      return ServiceError.NetworkError;
    }
  }

  return ServiceError.ServerError;
}
