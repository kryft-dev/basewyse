import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <main className="p-8">
      <h1 className="text-4xl font-bold">Basewyse</h1>
      <p className="mt-4 text-lg">
        The open-source app small agencies run on: sales, projects, chat, money and a client portal.
        Coming soon.
      </p>
    </main>
  );
}
