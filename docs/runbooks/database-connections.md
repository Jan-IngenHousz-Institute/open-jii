# database-connections

**More than 80 connections are open to the database.** Each backend task opens up to ten
connections on demand (`SHARED_POOL_SIZE` in `packages/database/src/postgres/database.ts`).
Three tasks can hold 30 connections. A rolling deploy can briefly double that to 60 while
the old and new tasks run together. The migration task and the weekly metrics publisher
add one each while they run.

The alert threshold exceeds that budget. Check the running task count and look for clients
opening extra pools or leaving connections open.

## Who holds them

Connection logging is on, so the cluster's PostgreSQL log in CloudWatch
(`/aws/rds/cluster/<cluster>/postgresql`) records every connection with its user and address. With
a database session:

```sql
SELECT usename, application_name, client_addr, state, count(*)
FROM pg_stat_activity
GROUP BY 1, 2, 3, 4
ORDER BY 5 DESC;
```

## Likely causes, most common first

- **A client created per request.** Code that builds its own `postgres` client instead of using the
  shared one opens a connection each time it runs. Compare the onset with recent deploys; the
  commit that added the import is usually the cause.
- **Tasks piling up.** A deploy stuck with new tasks failing and restarting keeps each task's
  connections open until it stops. The ECS service events show it, and `api-hosts-unhealthy` often
  fires alongside.

## Closing

Name the client that held them. Confirm the count is back within the budget for the running tasks.
