// Cloudflare Pages Function for /api/richiesta-demo (ADR 016); the logic is in
// shared/demo-function.ts. Bindings of the Pages project (docs/runbooks/sito-pubblico.md §3):
//   DEMO_MAILER service binding to the feedway-demo-mail Worker, which sends the email
//   DEMO_LIMIT  KV namespace that counts the requests (shared/demo-limit.ts); without it, no limit
import {
  handleDemoCheck,
  handleDemoPost,
  type DemoFunctionEnv,
} from '../../shared/demo-function.ts'

interface Context {
  request: Request
  env: DemoFunctionEnv
}

export function onRequestPost({ request, env }: Context): Promise<Response> {
  return handleDemoPost(request, env, Date.now())
}

/** Whether the form can send, without sending: checked by the «Sito pubblico» workflow. */
export function onRequestGet({ env }: Context): Promise<Response> {
  return handleDemoCheck(env)
}
