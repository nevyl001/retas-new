import React, { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { BrandingTransitionGate } from "./BrandingTransitionGate";
import {
  beginBrandingTransition,
  endBrandingTransition,
  markBrandingBootstrapReady,
} from "./brandingTransition";

function DraftForm() {
  const [value, setValue] = useState("");
  return (
    <input
      aria-label="borrador"
      value={value}
      onChange={(e) => setValue(e.target.value)}
    />
  );
}

describe("BrandingTransitionGate", () => {
  beforeEach(() => {
    markBrandingBootstrapReady();
  });

  it("conserva el estado local del hijo tras beginBrandingTransition (vuelta de pestaña)", () => {
    render(
      <BrandingTransitionGate>
        <DraftForm />
      </BrandingTransitionGate>
    );

    const input = screen.getByLabelText("borrador") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "RIV-parcial" } });
    expect(input.value).toBe("RIV-parcial");

    act(() => {
      beginBrandingTransition("session-restore");
    });
    // Antes el gate devolvía null y remountaba el hijo vacío.
    expect(
      (screen.getByLabelText("borrador") as HTMLInputElement).value
    ).toBe("RIV-parcial");

    act(() => {
      endBrandingTransition("session-restore");
    });
    expect(
      (screen.getByLabelText("borrador") as HTMLInputElement).value
    ).toBe("RIV-parcial");
  });
});
