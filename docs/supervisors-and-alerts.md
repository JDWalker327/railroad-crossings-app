# Rail 1 supervisors and closure alerts

Run `supabase/migrations/20261239_supervisors_and_alerts.sql` once in the
Supabase SQL editor, then redeploy.

## Supervisors

In **Account → Add a user**, pick account type **Railroad supervisor (Rail 1)**
and company name **Rail 1**. Supervisors can post closures and also see the
**Closures by subdivision** view. Rail 1 office accounts still view only.

## Closure alerts

On the Post closure form, tick the people under **Alert these people when you
post**. Each picked person sees a yellow flag at the top of the app until they
tap **View** and mark the alert read.
