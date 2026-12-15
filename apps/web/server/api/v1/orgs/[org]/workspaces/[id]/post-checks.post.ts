import { checkPost } from '@app/application'
import { postCheckRoute } from '@app/contracts'

export default defineApiRoute(
  postCheckRoute,
  async ({ actor, params, body, event }) => {
    const { shareToFeed, instagramCollaborators, cover, caption, postId, choices, ...rest } = body
    const { invalidChoices, ...report } = await checkPost(useDeps(), actor, {
      ...rest,
      workspaceId: params.id,
      // `exactOptionalPropertyTypes`: an absent field stays absent
      ...(cover === undefined ? {} : { cover }),
      ...(postId === undefined ? {} : { postId }),
      choices: choices.map(({ crop, ...c }) => (crop === undefined ? c : { ...c, crop })),
      caption: {
        common: caption.common,
        ...(caption.instagram === undefined ? {} : { instagram: caption.instagram }),
        ...(caption.facebook === undefined ? {} : { facebook: caption.facebook }),
      },
      shareToFeed: shareToFeed ?? true,
      instagramCollaborators: instagramCollaborators ?? [],
    })
    // the engine leaves an orphan choice out (D-54); a request with one is a wrong body
    if (invalidChoices.length > 0)
      throw new HttpProblem('VALIDATION', {
        issues: invalidChoices.map((c) => ({
          path: ['choices', body.choices.findIndex((x) => x.key === c.key)],
          message: INVALID_CHOICE_MESSAGE,
        })),
      })
    // the server's own time, beside the browser's (test of 0.20.0, point 5: 26.8 s seen, 5 s here)
    setServerTiming(event)
    return { ...report, scheduledAt: report.scheduledAt?.toISOString() ?? null }
  },
  { rateLimit: { ...POST_CHECKS_RATE_LIMIT, by: 'user' } },
)
