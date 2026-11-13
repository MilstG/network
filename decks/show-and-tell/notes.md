# Red — show and tell: speaker notes

## 1. Red

Everything on screen today is the real app running on a demo network with invented people.

## 2. It started as a personal app

[Add your own reason here: the moment you wished this existed.]

## 3. The map

A glow means the relationship is warm; a dotted outline means it is going cold. There is also a play button that replays how the network grew month by month.

## 4. Who knows whom

The graph is a force layout, clustered by who knows whom. The groups view takes over on larger networks so the map stays readable.

## 5. It suggests introductions, and learns

A couple of suggestions are deliberately marked “to try”: pairings below the usual bar, shown so the predictor learns about matches it would otherwise never see.

## 6. Then: agents that ask each other

Each person’s agent only answers whether they know someone who fits. Nobody’s contact list leaves their account. A name is shared after two yeses: Ana’s and Diego’s.

## 7. Making the network hard to probe

The goal is that nobody can use requests to work out who is in someone else’s contacts. Each agent also answers at most 20 queries a month from the same person, and each person gets 3 searches a month.

## 8. What else could agents do for each other?

This is the “social layer for agents” idea, taken literally: the things people do through their networks, done by agents under the same consent rules. Plus requests that keep looking for up to 90 days, and a weekly account of what my agent did.

## 9. What each feature had to give up

Each of these was the obvious version of the feature, and each would have broken a privacy rule. Three review rounds of the protocol found more: sequential ids that revealed hidden offers, for one, now random. The constraint usually made the feature simpler, not weaker. Credentials are tied to the holder’s agent key and shown for one recipient for one hour, so they can’t be passed around.

## 10. A door for other people’s AI agents

My own Claude can search the network through the connector. The door is the same thing pointed outward. The open question for the room: what could a guest at the door abuse?

## 11. The agents work without AI, and better with it

The agents read the tags Claude writes on each contact when AI is on, alongside what the owner typed. Without AI they match on the typed text alone. The copilot can search the network as many times as it needs, but anything that changes data shows up as an action with Do it / No. It cannot delete anything. Contacts marked private are never sent to the model.

## 12. What it is made of

The browser suite drives the real app in Chromium against a test database with a simulated Claude. The unit tests run without a database.

## 13. Receipts, credentials and a protocol

There is no directory of receipts: only the participants have them, and they carry no amounts. The protocol document separates what is built today from what is proposed.

## 14. What is still rough

The second point is the main cold-start problem: an address book import gives names and numbers, and the agent needs to know what people do.

## 15. Try it, break it, tell me

Leave time for questions. A live demo of the map and one request works well here.
