---
title: "Billing the Ads: Building an HMAC-Signed Webhook Pipeline with Zero-Downtime Key Rotation"
date: "2026-12-15T10:00:00+00:00"
author: "Dan Oak"
description: "How we built a charge ingestion pipeline in C#: HMAC-SHA256 webhook authentication, dual-key rotation, idempotency, and the path from a signed webhook to a partner invoice."
draft: false
tags: ["HMAC", "Security", "Webhooks", "C#", "System Design", "Key Rotation"]
categories: ["Development", "Dev Log"]
---

If you've ever wondered what happens between "an ad platform says *this restaurant ran a sponsored listing and owes us money*" and "that money shows up on the restaurant's invoice", this post is for you. At work I've been building the pipeline that does exactly that: a charge intake service on the receiving end, and a billing pipeline on the other side. It spans a couple of services and one very useful crypto primitive. I'll walk through the whole flow, with a focus on the two bits I'm happiest about: the HMAC-SHA256 signature verification, and the dual-key rotation that lets us swap secrets without dropping a single webhook.

## The flow at a glance

Our retail media platform bills us for the clicks and impressions generated when restaurants run sponsored listing campaigns. Those charges arrive at our front door as webhooks:

```
Ad platform ──signed webhook POST──▶ API gateway ──▶ Charge intake service
                                                                          │  (HMAC auth, idempotency, queue)
                                                                          ▼
                                                            Kafka: ChargeReceived event
                                                                          │
                                                                          ▼
                                                                  Charge worker
                                                                          │  (campaign gating, dedupe)
                                                                          ▼
                                                            Kafka: BillableItemCreated event
                                                                          │
                                                                          ▼
                                                              Aggregator ──▶ DynamoDB billing store
                                                                          │
                                                                          ▼
                                                              Scheduler (weekly) ──▶ Invoicing API
```

Every box is a service in the pipeline. The interesting part is that every hop has to answer the same question: *can we trust this message, and have we already processed it?* The answers look different at each hop, but the philosophy is the same.

## Step one: making the front door trustworthy

The first problem was authentication. The ad platform sends us charge webhooks, and a webhook is just an HTTP POST from the internet. That means anyone who finds the URL can POST whatever they like to it, including fake charges. We needed a way to prove two things: that the request really came from the ad platform, and that the body hadn't been tampered with in transit.

The journey to the answer was not straight. We went through three iterations:

1. **Basic Auth at the gateway** : our first plan was to let the API gateway handle HTTP Basic Authentication natively. Turns out that's not a supported auth mechanism at the gateway level.
1. **OIDC** : we were then advised to use OIDC for service-to-service auth. Nobody could give us clear guidance on how to configure it for an *external* webhook sender, so the approach stalled.
1. **HMAC-SHA256 (chosen)** : we settled on application-level signature verification, because it's the pattern the ad platform natively supports (they sign every webhook with an `X-Signature-256` header), and it's the same approach already running in production in a sibling service. It's also the same scheme GitHub uses for webhook signatures, so if you've ever verified one of those, you already understand the concept.

Why application-level and not gateway-level? Three reasons:

- **Per-tenant secrets.** The HMAC secret varies per tenant (uk, de, nl...). The gateway would have to parse the URL path, look up the right secret, and validate. There's no off-the-shelf mechanism for route-parameter-driven secret resolution.
- **Body hashing.** HMAC validation needs the *entire* request body. At the application level, ASP.NET Core's `EnableBuffering()` handles that natively and resets the stream so the endpoint can still deserialize the body normally.
- **Precedent.** A sister team's integration with the same ad platform already does exactly this. Copying a proven pattern beats inventing a new one.

## The signature check itself

The ad platform computes `HMAC-SHA256(secret, body)` over the raw request body and sends it as `sha256=<hex>` in the `X-Signature-256` header. We recompute the same hash with our stored secret and compare. The validator is deliberately tiny:

```csharp
public bool IsValid(string secret, byte[] payload, string signature)
{
    if (!signature.StartsWith("sha256=", StringComparison.Ordinal))
    {
        return false;
    }

    var expectedHash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), payload);
    var expectedSignature = "sha256=" + Convert.ToHexStringLower(expectedHash);

    return CryptographicOperations.FixedTimeEquals(
        Encoding.UTF8.GetBytes(expectedSignature),
        Encoding.UTF8.GetBytes(signature));
}
```

Two details I'd highlight:

- **Constant-time comparison.** A naive `==` on strings exits at the first differing byte, which leaks timing information. For signature checks you always want constant-time comparison, and .NET ships one: `CryptographicOperations.FixedTimeEquals`.
- **Buffered body.** A small middleware extracts the tenant from the URL path (so we know *which* secret to use) and calls `EnableBuffering()` before auth runs. The handler reads the body, verifies, then rewinds it (`Body.Position = 0`) so the endpoint can deserialize the charges as normal.

The whole thing is a standard ASP.NET Core `AuthenticationHandler<T>` registered as its own scheme alongside the JWT Bearer scheme the gateway uses for internal traffic. The charges endpoint just declares `.RequireAuthorization("WebhookScheme")` and the framework does the rest. Every outcome (missing header, unconfigured tenant, signature mismatch, success, secondary-key usage) gets logged with a dedicated event ID so we can alert on failures and tell the difference between "attacker probing us" and "rotation in progress".

## Dual-key rotation: swapping secrets without downtime

Secrets leak. Staff leave. Keys expire on someone else's schedule. The question that shaped this design was: *when we need to change a tenant's webhook secret, how do we do it without a window where webhooks get rejected?*

The answer is that each tenant gets **two secrets**: a `PrimarySecret` and an optional `SecondarySecret`.

```json
{
  "WebhookAuth": {
    "Tenants": {
      "de": {
        "PrimarySecret": "<from-secrets-manager>",
        "SecondarySecret": "<from-secrets-manager-optional>"
      }
    }
  }
}
```

The auth handler tries the primary first. If that fails, it tries the secondary. If *that* fails, the request is rejected with a 401. The rotation procedure is then almost boringly simple:

1. Generate a new secret. Set it as `PrimarySecret`, move the current secret to `SecondarySecret`.
1. Deploy. **Both keys now validate.**
1. Share the new key with the ad platform and wait for them to switch over.
1. Monitor the logs. Every request authenticated via the secondary key emits a warning. That's our progress signal.
1. Once those warnings stop appearing, all traffic is on the new key. Remove `SecondarySecret` and deploy.

The lifecycle looks like this:

```
 Steady state            Rotation in progress          Waiting on sender           Cleanup
┌──────────────┐       ┌──────────────────────┐       ┌──────────────────────┐     ┌──────────────┐
│ Primary: A   │       │ Primary: B (new)     │       │ Primary: B           │     │ Primary: B   │
│              │ ────▶ │ Secondary: A (old)   │ ───▶ │ Share B with sender, │ ──▶ │              │
│ All traffic  │ gen.  │ Deploy: both validate│ share│ watch for secondary- │ done│ No secondary │
│ uses A       │ key B │                      │     │ key warnings to stop │     │              │
└──────────────┘       └──────────────────────┘       └──────────────────────┘     └──────────────┘
```

The nice thing about this design is what it buys you during *incidents*, not just routine rotations:

- **The ad platform hasn't switched yet?** No problem. The old key still validates as secondary, so charges keep flowing while you coordinate the cutover. No maintenance window, no dropped webhooks.
- **Something goes wrong after the switch?** Flip it back: set the old secret as primary again and deploy. The new key is still valid as secondary until the ad platform has genuinely stopped using it.
- **Emergency rotation (a secret is compromised)?** Same procedure, just faster: the new secret goes live immediately as primary, and the compromised one is demoted to secondary for however long it takes the ad platform to pick up the new one. You're never forced to choose between "reject every webhook" and "keep accepting a leaked key".
- **Downtime on either side?** Because verification is stateless per request and secrets live in config (injected from a secrets manager), there's no handshake state to lose. A pod restart mid-rotation changes nothing about which keys are valid.

## Trusting the message, not just the sender

Once a webhook is authenticated, there's still the dedupe problem: webhooks get redelivered. The sender might retry, our own scaling might cause a duplicate delivery, and a duplicate charge becomes a double-charged partner, which is a conversation nobody wants.

So every charge carries an `eventId`, and before processing we check it against a DynamoDB idempotency table with a one-day TTL. Two small lessons learned here, both fixed in production:

- The TTL must be based on **ingestion time**, not the event's own timestamp. A redelivered event from three days ago would otherwise look "already expired" and get processed twice.
- Invert the boolean logic and *skip* duplicates explicitly, with a log line, rather than silently filtering them.

## Surviving 40,000-item batches

The largest tenant sends charges in big batches: up to ~40k items in a single webhook. The first version of the endpoint processed them synchronously, inside the HTTP request. That meant 504 and 499 timeouts whenever a batch was big or Kafka was briefly slow. The fix was to stop doing work in the request thread:

- The endpoint validates and writes the batch to a **bounded in-memory `Channel`**, then immediately returns `202 Accepted`.
- A **`BackgroundService`** reads from the channel and does the real work: idempotency check, DynamoDB write, Kafka publish.
- The channel is bounded with `FullMode.Wait`, so if the processor falls behind, the HTTP handler applies backpressure instead of letting memory explode.
- On shutdown, the processor **drains** remaining items (with a 45s timeout, deliberately under the host's 60s shutdown timeout) so accepted charges are never silently dropped.
- Per-item processing is wrapped in a **Polly retry pipeline** with exponential backoff and jitter for transient DynamoDB/Kafka failures.
- Channel depth is exposed as an **OpenTelemetry gauge** so the dashboard can show queue pressure per pod.

The producer side uses [Paramore Brighter](https://github.com/BrighterCommand/Brighter) to publish charge-received CloudEvents to Kafka, partitioned by `partnerId` so charges for the same partner stay ordered.

## The other side: from charge to invoice

Downstream lives the billing pipeline. The first service there is a **charge worker**, a Brighter-based Kafka consumer that picks up charge-received events and turns them into billable items. Its job is gating and dedupe:

- It checks the campaign against the campaign API and only processes campaigns on the **new billing path** (legacy and hybrid campaigns are handled by the old pipeline).
- It resolves the underlying order for the charge and enforces **order-level idempotency**: multiple ad platform charges can share the same order, and an order may only ever produce one billable event. The claim is made *before* publishing (a conditional DynamoDB write), so two workers processing charges for the same order concurrently can't both emit a billable event.
- It maps the charge to a billable-item-created event and posts it back to Kafka.

Next comes the **aggregator**, which consumes those billable-item events and projects them into a DynamoDB billing store: the aggregated per-partner, per-week invoice data. From there, the **scheduler** runs weekly (midnight Sunday, cron job) and hands the aggregated charges to the invoicing team's API.

So the full journey of one charge is: *signed webhook, authenticated, deduped, queued, published to Kafka, gated, deduped again at order level, aggregated into the billing store, invoiced.* Five different "have we seen this before?" checks, because each hop has a different failure mode. Redundant? A little. But every one of them has caught something in production.

## The next improvement: a durable queue

The channel approach solved the timeout problem, but it has a weakness I'm not happy with: it's in-memory. We return `202 Accepted` before the charge is actually processed, so if a pod dies hard (an OOM kill, a node failure) rather than shutting down gracefully, anything sitting in its channel is lost, and the sender believes those charges were accepted. The graceful-shutdown drain covers deploys, but it can't cover a crash.

A more persistent queue would close that gap. Something like SQS (or even a Kafka topic at the edge) means the message outlives the pod: if a worker dies, another worker picks the item up from the queue instead of it vanishing with the dead pod. The trade-offs are real: an extra hop of latency, more moving parts, and at-least-once delivery semantics that put even more weight on the idempotency checks we already have. But for a pipeline where a dropped charge is a dropped invoice, durability at the edge is worth it. It's the first thing I'd change if I rebuilt this today.

## Lessons learned

- **Webhook auth is a solved problem: use the solved problem.** HMAC-SHA256 body signing is the GitHub pattern for a reason. Don't invent anything when the sender already supports a standard.
- **Constant-time comparison, always.** `CryptographicOperations.FixedTimeEquals` is right there in the BCL.
- **Design for the rotation, not just the happy path.** The dual-key scheme cost almost nothing to build and turned "we need to change this secret" from a risky coordinated event into a config change and a deploy.
- **Emit a signal for every interesting state.** A warning log every time the secondary key authenticates a request is what tells us rotation is still in progress. Without it you're guessing.
- **Don't do slow work in an HTTP request thread.** Channel plus BackgroundService plus bounded backpressure turned a flaky endpoint into a boring one, which is the highest compliment I can pay an endpoint.
- **Idempotency at every hop.** You will not get it right with a single check. The claim-before-publish pattern in the charge worker is the one I'd copy first.

Thanks for reading. If any of this sounds like it would be useful on your team, the general shape of the design (adapter at the edge, queue behind it, idempotency at every hop, dual-key rotation for secrets) transfers to almost any webhook-fed system. And if you have questions, don't hesitate to get in touch.
