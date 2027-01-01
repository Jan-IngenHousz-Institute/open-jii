# Device jobs rig

A firmware rollout is an AWS IoT job, and AWS IoT has no local version. This app is a stand-in for
the part of it that rollouts use, together with as many virtual Ambytes as you ask for. Use it to
run rollout code on your laptop with no AWS account and no hardware. It is never deployed.

The virtual Ambyte copies the firmware at commit `2f97061090` (v2.25.1) of `ambyte-iot`. The files
under `src/virtual-ambyte/` name the C files they copy. If the two disagree, the firmware is right
and this app has a bug.

## Start it

You need Node 26 or later, the version in `.nvmrc`, and the workspace's packages. From the root of
the repository:

```bash
pnpm install
pnpm --filter device-jobs-rig start --healthy 3 --rolls-back 1 --never-connects 1 --running-version 1.2.0
```

The terminal prints a line for every change on every unit. It prints the whole list when a job
ends, and whenever you press Enter. To see something happen without the backend, send an example
job for an empty v1.3.0 image from a second terminal:

```bash
pnpm --filter device-jobs-rig example --count 5
```

Three units succeed with running version 1.3.0. One fails with `new image rolled back after
reboot`. The last one never connects, so its execution stays queued and the job never completes.
`example` also takes `--version`, `--family`, `--prefix` and `--endpoint`. Try `--family ambit` and
every unit that is online rejects the job.

## Behaviours

Each is an option that takes a count, and the counts add up to one numbered series
(`virtual-ambyte-001` and on, or your own `--prefix`). With no counts you get three healthy units.

| Option                      | What the unit does                                    | What the job shows                             |
| --------------------------- | ----------------------------------------------------- | ---------------------------------------------- |
| `--healthy`                 | Downloads, checks, reboots, confirms the image        | `SUCCEEDED`, `running this version`            |
| `--rolls-back`              | Boots the image, never gets online, goes back         | `FAILED`, `new image rolled back after reboot` |
| `--busy`                    | Has another maintenance task, asks again later        | stays `QUEUED`, nothing reported               |
| `--never-connects`          | Stays offline                                         | stays `QUEUED`                                 |
| `--no-jobs-policy`          | Connects, and the broker refuses its job topics       | stays `QUEUED`                                 |
| `--protects-before-install` | Refuses to flash on a weak battery, asks again later  | stays `QUEUED`, nothing reported               |
| `--protects-during-install` | The same, after it reported the start                 | stays `IN_PROGRESS` until the job's timeout    |
| `--refuses-signature`       | Trusts another key than the one that signed the image | `FAILED`, `signature_invalid`                  |

`--refuses-signature` needs units on 2.12.0 or later. Older ones check no signature, so the rig does
not start with that combination.

A busy or protecting unit stays that way, unless `--recovers-after 2` lets it recover on its second
retry.

The backend targets devices by the thing names in its database. Give units those names with
`--thing`, as often as you like:

```bash
pnpm --filter device-jobs-rig start --thing seed-ambyte-gw-01=healthy --thing seed-ambyte-gw-02=busy
```

CreateJob refuses a whole job when one of its targets is no unit of this rig, as AWS does for a
thing it does not know. Start a device that should stay silent as `never-connects`. To delete a
thing while the rig runs, with the jobs it was offered staying as they are:

```bash
curl -X DELETE http://127.0.0.1:8930/rig/things/seed-ambyte-gw-02
```

## Versions and signatures

Units start on 2.24.0. From v2.12.0 on, an Ambyte installs only what the release key signed, so a
rollout of a real release works and the unsigned example image fails with `signature_invalid`. Start
units on an older version with `--running-version` to let them take unsigned images. If you sign your
own images, name your key's digest with `--trusted-key`. The default is the production key.

## Waits

The real waits are too long to sit through, so these are short by default.

| Option                  | Default | On a real Ambyte or on AWS                                                |
| ----------------------- | ------- | ------------------------------------------------------------------------- |
| `--retry-seconds`       | 10      | 10 minutes until a busy or protecting unit asks again                     |
| `--reboot-seconds`      | 2       | Not measured. It includes the boot and joining the network again          |
| `--health-gate-seconds` | 5       | 5 minutes for a new image to get online before the unit rolls back        |
| `--minute-seconds`      | 60      | A minute, for `maximumPerMinute` and `inProgressTimeoutInMinutes` in jobs |
| `--offer-seconds`       | 3       | About 3 seconds to the first offer, and 5 more to the next ones           |
| `--cancel-seconds`      | 7       | 6 to 10 seconds until a canceled job's queued units lose it, once 53      |

## Point AWS clients at it

Job calls and image uploads both go to `http://127.0.0.1:8930`, the address the rig prints. The rig
reads from the request's signature which service a call is for, so any credentials will do. The
backend's own settings are in its README.

`http://localhost:8930` is the same address, but give the S3 client `forcePathStyle: true` with it.
Without that the client calls `<bucket>.localhost`, a name that not every machine resolves.

- CreateJob, DescribeJob, GetJobDocument, ListJobExecutionsForJob, DescribeJobExecution, CancelJob
  and CancelJobExecution work as the SDK sends them.
- Every other call gets an `InvalidRequestException`, such as DeleteJob, UpdateJob and ListJobs. So
  does a CreateJob setting that the rig does not act on, such as a schedule or a thing group.
- PutObject and HeadObject work, and a wrong SHA-256 or CRC32 is refused.
- Descriptions, comments and status details follow AWS's limits. A line break in one is refused.
- In a job document, `${aws:iot:s3-presigned-url:https://s3.<region>.amazonaws.com/<bucket>/<key>}`
  becomes a signed https link to the stored object, made anew each time a unit asks.

The download is more lenient than S3 in ways that can hide a mistake:

- The rig signs a link for any bucket and any object, whatever role the job names. On AWS the link
  has the rights of that role, which may read the firmware bucket only. With a mistyped role or
  another bucket the unit gets no image, and the job fails.
- The rig's links are short. A real one carries a session token of 720 characters and was 1,202 to
  1,220 bytes long for an object key of 92 characters. An Ambyte rejects a link of 2,048 bytes or
  more with `job document exceeds device limits`. A long object key can pass here and fail in the
  field.
- A virtual Ambyte downloads from the rig only. It trusts no public certificate and follows no
  redirect, so a job that links to a GitHub release fails here and installs on a real Ambyte.

Devices connect over MQTT with TLS on 8931, and download over https on 8932. A unit may use the job
topics that the platform's own policy allows, and no others. Change the ports with `--http-port`,
`--mqtt-port` and `--download-port`. Everything listens on this machine only.

To see how your code takes throttling, switch it on for a while. The SDK makes three attempts by
itself, within a few seconds, so the rig refuses to throttle for less than 10:

```bash
curl -X PUT "http://127.0.0.1:8930/rig/throttle?seconds=60"
curl -X DELETE http://127.0.0.1:8930/rig/throttle
```

## What it does not know

Jobs and images live in memory. Restart the rig and they are gone, and a job the backend still
follows answers `ResourceNotFoundException`.

These answers are AWS's own, tried on dev on 1 January 2027:

- CreateJob with a target that is no thing answers `ResourceNotFoundException`, and nobody gets a job.
- CreateJob with a job id that is taken answers `ResourceAlreadyExistsException`, also with the
  same document and targets.
- A new job has no execution. The first thing gets its own after about 3 seconds, the rest of the
  first minute's share about 5 seconds later, and the next share a minute after the first offer.
- A thing that was not offered the job yet has no execution, so DescribeJobExecution answers
  `ResourceNotFoundException` and the list leaves it out.
- `processingTargets` holds the ARN of the thing that was offered last. It never says who still waits.
- `isConcurrent` is true until every target has an execution, true again on a canceled job and absent
  on a completed one.
- An execution can go from `QUEUED` straight to `SUCCEEDED`, `FAILED` or `REJECTED`. The first two
  then carry the time of the report as `startedAt`.
- The abort rule divides the failures by the executions that ended, and waits until the smallest
  number has ended. Succeeded, rejected and canceled ones count as ended, so a success can set it off.
- An aborted job carries `ABORT_CANCEL` and a comment with the counts. A canceled job has no
  `completedAt`.
- After a cancel or an abort, queued executions stay queued for some seconds. A unit that asks in that
  time still gets the job with a fresh link, and may start and report. One that started may finish.
- Canceling a job that already ended answers `InvalidRequestException`.
- A deleted thing keeps its queued execution for at least 5 minutes, and canceling that still works.

These differences are known:

- A timeout comes exactly on time here, and up to 60 seconds later on AWS.
- A job completes here with its last execution. AWS took 12 to 13 seconds.
- An abort comes here with the report that causes it. AWS took up to 5 seconds.
- The counts in `jobProcessDetails` are exact here. On AWS they run up to 3 seconds behind.

These are a reading of the AWS documentation, or a guess, that nobody has compared with AWS yet:

- A `TIMED_OUT` execution counts as ended for the abort rule.
- A forced cancel takes as long to reach the units that started as the ones that did not.
- An abort rule on another failure type than `FAILED` words its comment in the same way.
- More than 100 targets answers `LimitExceededException`.
- A presigned link in a job without a presign role answers `InvalidRequestException`.
- A deleted thing keeps its execution for good. AWS may turn it into `REMOVED` later.
- A unit whose thing was deleted can still take the job it was offered.

## Keys

The rig makes a certificate authority, a server certificate and one certificate per unit each time it
starts, in `.certificates/`, which git ignores. A certificate from the last run does not work in the
next.

A virtual Ambyte takes an endpoint, a client id, a certificate and a key, and nothing in it knows
about the rig. That is what it will need to connect to AWS on dev one day.

## Work on it

```bash
pnpm --filter device-jobs-rig test
pnpm --filter device-jobs-rig check-types
pnpm --filter device-jobs-rig lint
```

The tests call the rig with the real AWS SDK clients, on ports the system picks. They sign images
with a key they make themselves.
