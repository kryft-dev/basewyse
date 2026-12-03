# oRPC is the one API

Every read and write goes through oRPC procedures. The web app calls them through TanStack Query, the phone app calls the same procedures over HTTP, and the public API is the same procedures with generated OpenAPI docs. TanStack Start server functions alone were rejected because they only serve the web bundle; the phone app, built alongside the web app, would have forced a second API. Server functions remain for web-only work such as loading data for server rendering, and they call the same procedures rather than the database.
