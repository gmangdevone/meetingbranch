import { render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { ZelleRecipientCard } from "./ZelleRecipientCard";

it("shows only the Zelle contact when no recipient name is set", () => {
  render(<ZelleRecipientCard name={null} contact="laceyfamily1968@gmail.com" />);
  expect(screen.getByText("laceyfamily1968@gmail.com")).toBeInTheDocument();
  expect(screen.queryByText("Recipient name")).not.toBeInTheDocument();
  expect(screen.queryByText(/check that your bank shows the name/i)).not.toBeInTheDocument();
});

it("shows the recipient name when one is set", () => {
  render(<ZelleRecipientCard name="Lacey Family 1968" contact="laceyfamily1968@gmail.com" />);
  expect(screen.getByText("Recipient name")).toBeInTheDocument();
  expect(screen.getAllByText("Lacey Family 1968").length).toBeGreaterThan(0);
});
