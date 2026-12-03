# WebSockets for realtime

Chat, presence, typing and live updates run over WebSockets, served by Nitro next to the app. Each app instance holds its own sockets, and Valkey pub/sub carries events between instances, so the app scales past one container. Server-sent events were simpler but one-way; WebSockets were chosen so typing and presence need no second channel later. The phone app uses the same socket protocol.
