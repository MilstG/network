# For people who run an installation

*You host the server. Your users keep their contacts on it, and some of those contacts are people who never
joined.*

## What you are responsible for

Each person on your installation keeps a network of contacts: names, phones, emails, what they do. Those people
did not sign up for anything. Where you are, that usually makes you a data controller for that data, with duties
toward them. This page says what the protocol and the reference installation already do, and what is left to
you. It is not legal advice: have counsel review how you run it, with the checklist at the end.

## What the protocol already minimizes

- **Contacts never leave the installation.** No message carries a contact, a list or a date about a
  relationship. Other installations get "there is a path" and how close it is (SPEC §2, I1 and I2).
- **Nobody is named before they agree.** A person's name crosses to another installation only after they said yes
  to that one introduction, from their own link (I3).
- **The person is told.** Their link page says why they got it, that nobody learns about them until they say yes,
  how to opt out everywhere, and to write to whoever sent the link to see or delete what is kept (SPEC §11.1).
- **The opt-out registry holds no phone or email.** Only a value your installation's key computes (SPEC §5.11).

## What is kept, and for how long

| What | Kept |
|---|---|
| Who matched an offer that ended | 30 days, or until the search is closed |
| The need and the names of a finished search | 1 year |
| The log of asks (who asked whom, which concepts) | 60 days |
| Searches that came from another installation | 180 days |
| Signals (questions, opportunities, references) | 100 days |
| Pairing codes and connections nobody confirmed | 72 hours |
| Opt-out confirmation requests | 48 hours |
| Weekly backups | the last 8 |

Contacts themselves are kept until their owner deletes them. A deleted contact stays in the backups made before.

## Opt-outs

- **By email.** `/no-ofrecer` mails a one-time link, valid 48 hours, and only opening it records the opt-out. That
  needs a mail server: set `SMTP_URL`, and `APP_ORIGIN` to your public address. Without them the page refuses
  (`no_mail`) and tells the person to use the option in a link they got.
- **By phone.** A phone cannot be checked by mail, so the page refuses it. The person ticks "don't propose me" on
  an introduction link or on the link to fill in their profile.
- **Undoing.** An email opt-out is undone from the same page, again with a confirmed email. A phone opt-out
  cannot be undone by the person, because whoever made the link holds it too. If someone asks you, make sure it is
  really them first. You cannot find their entry by looking at the database: entries are values only your key
  computes. The registry can be cleared for a person's keys with the reference's `agents.optoutRemove(keys)`, given
  their phone or email (the keys are `wpp.claimKeysOf({ phones, emails })`). Contacts already marked "do not offer"
  stay marked until each network's owner changes them.
- **Linked installations** ask yours, blind, before they introduce someone, and you ask theirs. Up to 200 values per
  link per day; see SPEC §5.11 for what each side learns.

## Requests for access or erasure

A person may ask what is kept about them, or ask for it to be deleted. Their data lives in the networks of the
people who keep them as a contact, and each network belongs to whoever keeps it. The reference does not automate
erasure across those networks. Decide with counsel how you handle it: who confirms the person's identity, which
networks you look in, whether you ask the owners or act yourself, and how you answer within the time the law
gives you. Record what you did. Remember the backups.

## Encryption at rest

Set `DATA_KEY` to a long random string. Phones, emails, notes, the content of searches and offers, receipt
contents, signing keys and link secrets are then stored encrypted. Who asked whom, when, and how it ended stay
readable, because they are queried. The running server holds the key, so this protects against a copy of the
database, not against whoever runs the server. Keep the key outside the database and its backups. If it is lost
or changed, the server does not start and the encrypted data cannot be read.

## Running several processes

All processes share one Postgres database. Locks are Postgres advisory locks taken on a pool of their own, of
`LOCK_POOL` connections per process (25 by default): count them in the database's connection limit. Seen request
signatures and the per-link limit are shared. The background job runs in one process at a time. Limits per client
address before authentication are counted in each process, so with several processes they are that many times
looser; put a limit in front if that matters to you.

## A checklist for your lawyer

- **What data:** contacts entered or imported by your users (names, phones, emails, companies, what they do,
  notes), the introductions made with them, and an opt-out registry that holds no phone or email.
- **Why:** so that your users can ask for and make introductions they and the person introduced agree to.
- **How long:** the table above; contacts until their owner deletes them; backups for 8 weeks.
- **Who sees it:** the user who keeps the contact; you, technically, as operator; another installation, only a
  name after that person said yes to that introduction. Nobody else through the protocol; list what else your
  installation shares (an AI provider, if your users' assistant is on; a mail provider).
- **How people opt out:** the option on any link they get, or `/no-ofrecer` with a confirmed email. It holds on
  your installation and on every installation linked to it that supports `optout-lookup`.
- **How people get access or erasure:** by writing to whoever sent them the link, or to you. Who handles it, and
  how, is the part you still have to decide.
