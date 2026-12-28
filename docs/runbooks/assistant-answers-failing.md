# assistant-answers-failing

**More than a fifth of Ask openJII's answers failed in the last 15 minutes, out of at least ten.**
Researchers see a short message instead of an answer and can ask again.

## What is counted

The backend writes one `Answer ended` line for each answer, after the end is saved. It carries the
`turnId`, the `state` and, for a failure, the `failureReason`:

| Reason             | What happened                                                    |
| ------------------ | ---------------------------------------------------------------- |
| `provider_error`   | The model gave an error, no answer, or did not respond.          |
| `provider_refused` | The model refused the question or what was sent with it.         |
| `time_limit`       | The answer was not done after two minutes.                       |
| `interrupted`      | The backend stopped or lost the database while it was answering. |
| `answer_too_long`  | The answer reached its length limit.                             |

An answer the researcher stopped is not counted, and neither is one that ended because they signed
out or lost access (`session_ended`).

When a backend task crashes, its open answers are counted once a browser that shows the thread, or one
that opens it later, notices. So a crash can show here late or not at all. `api-hosts-unhealthy` is
the alert for a task that stops answering. It needs a few minutes, so a task that is
replaced sooner may not set it off.

## See what happened

Open the collapsed **Ask openJII** row on the Platform dashboard for the reasons per hour. Then read
the failed answers:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ ($.msg = "Answer ended") && ($.state = "failed") }'
```

For an error from the model, an `Answer failed` line with the same `turnId` holds the HTTP status:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ $.errorCode = "ASSISTANT_ANSWER_FAILED" }'
```

- **Two lines:** two attempts failed with an error. The backend tries once more if no text came yet.
- **One line:** one attempt failed with an error. That does not tell you whether there was a second one,
  because a second attempt can also end without a line, for example with no text.
- **No line:** no attempt failed with an error. With `provider_error`, the model ended without any text.

## Likely causes

- **`provider_error` with status 429:** the rate limit at the gateway is reached, or someone set it to
  zero to block the calls. Compare the number of answers with a usual day before raising it.
- **`provider_error` with status 403:** the backend may no longer call the model.
- **`provider_error` with status 500 or higher, or none:** the model or the gateway is down. Check
  the Databricks status page.
- **`time_limit`:** the model is slow, or the questions need many steps.
- **`interrupted`:** a deploy or a restart. After a deploy it stops by itself. Otherwise look at
  `api-hosts-unhealthy` and `database-connections`.

## What to do

If it does not stop by itself, pause the answers. Threads stay readable, and researchers see that
Ask openJII is paused. Only a limit of zero at the gateway stops calls that are not questions. [How to run Ask
openJII](../../apps/docs/content/developers/extending/ask-openjii.mdx) has the steps for this, for
another model and for the rate limit.

## Closing

Say in the alert's Slack thread which reason it was, what changed, and whether answers are on again.
