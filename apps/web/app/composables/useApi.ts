import type { FetchError } from 'ofetch'
import { withSupportCode } from '../utils/support-code'

/** The error body of our routes and of Better Auth, as far as the panel reads it. */
interface ErrorBody {
  error?: {
    code?: string
    message?: string
    requestId?: string
    reason?: string
    issues?: { path?: (string | number)[] }[]
  }
  code?: string
  message?: string
}

export interface ApiFailure {
  code: string
  message: string
  /** The field the error is about, to show it next to that field. */
  field: string | null
  /** HTTP status, 0 when the request never got an answer. */
  status: number
  /** Seconds to wait, from `Retry-After` on a 429. */
  retryAfter: number | null
  /** `reason` of a SECOND_FACTOR_REQUIRED answer. */
  reason: string | null
}

/**
 * Requests from the panel's pages: same origin, with the header the CSRF check asks for
 * (server/middleware/10.csrf.ts).
 */
export function useApi() {
  const i18n = useI18n()
  const session = useSession()

  function failure(error: unknown): ApiFailure {
    const fetchError = error as FetchError<ErrorBody> | undefined
    const data = fetchError?.data
    const retry = Number(fetchError?.response?.headers.get('retry-after') ?? '')
    const status = fetchError?.statusCode ?? fetchError?.response?.status ?? 0
    // no answer at all: the network, not an error of ours with a code to pass on (prova 0.19.0);
    // a request this page aborted, or a bug of ours before the request, is not the network
    const cause = (fetchError as { cause?: { name?: string } } | undefined)?.cause
    const noAnswer =
      status === 0 &&
      fetchError?.name === 'FetchError' &&
      !fetchError.response &&
      cause?.name !== 'AbortError'
    const code = data?.error?.code ?? data?.code ?? (noAnswer ? 'NETWORK' : 'INTERNAL')
    // the agency was suspended while the page was open: the layout shows it once `me` is fresh
    if (code === 'ORGANIZATION_SUSPENDED') void session.load().catch(() => undefined)
    const field = data?.error?.issues?.[0]?.path?.[0]?.toString() ?? null
    // Better Auth answers in English for its own codes: those have texts of ours (authErrors)
    const message = i18n.te(`authErrors.${code}`)
      ? i18n.t(`authErrors.${code}`)
      : (data?.error?.message ??
        data?.message ??
        (i18n.te(`errors.${code}`) ? i18n.t(`errors.${code}`) : ''))
    return {
      code,
      message: withSupportCode(
        message === '' ? i18n.t('errors.INTERNAL') : message,
        code,
        data?.error?.requestId,
        status > 0 ? `HTTP${String(status)}` : (error as { name?: string } | null)?.name,
      ),
      field,
      status,
      retryAfter: Number.isFinite(retry) && retry > 0 ? retry : null,
      reason: data?.error?.reason ?? null,
    }
  }

  function call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    return $fetch<T>(path, {
      method,
      headers: { ...headers, 'x-app-request': '1' },
      ...(body === undefined ? {} : { body }),
    })
  }

  return { call, failure }
}
