import { createFileRoute } from "@tanstack/react-router";
import { SandboxLayout } from "../components/sandbox/SandboxLayout";

export const Route = createFileRoute("/sandbox")({
  component: SandboxPage,
});

function SandboxPage() {
  return <SandboxLayout />;
}
