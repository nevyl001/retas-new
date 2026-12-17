import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TorneoExpressBannerManager } from "./TorneoExpressBannerManager";

const mockUpdateBanner = jest.fn();
const mockUploadBanner = jest.fn();
const mockRemoveBanner = jest.fn();

jest.mock("../../services/torneoExpressService", () => ({
  updateTorneoExpressBanner: (...args: unknown[]) => mockUpdateBanner(...args),
}));

jest.mock("../../lib/torneoExpress/uploadTorneoBanner", () => ({
  inspectTorneoBannerFile: jest.fn().mockResolvedValue({
    width: 1920,
    height: 640,
    recommendedFit: "cover",
  }),
  uploadTorneoExpressBanner: (...args: unknown[]) => mockUploadBanner(...args),
  removeTorneoBannerStorageObject: (...args: unknown[]) => mockRemoveBanner(...args),
}));

describe("TorneoExpressBannerManager", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdateBanner.mockResolvedValue({});
    mockRemoveBanner.mockResolvedValue(undefined);
  });

  it("permite ajustar modo contain/cover, posición vertical y guardar cambios", async () => {
    const onSaved = jest.fn();
    render(
      <TorneoExpressBannerManager
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        initialBannerUrl="https://cdn.example.com/banner.jpg"
        initialBannerFit="cover"
        initialBannerPositionY={50}
        onSaved={onSaved}
      />
    );

    const previewImg = screen.getByAltText("Banner de Daamn The Last Shot");
    expect(previewImg.style.objectPosition).toBe("50% 50%");

    fireEvent.click(screen.getByRole("button", { name: "Arriba" }));
    expect(previewImg.style.objectPosition).toBe("50% 0%");

    fireEvent.click(screen.getByRole("button", { name: "Guardar banner" }));
    await waitFor(() => {
      expect(mockUpdateBanner).toHaveBeenCalledWith("te-1", {
        banner_url: "https://cdn.example.com/banner.jpg",
        banner_fit: "cover",
        banner_position_y: 0,
      });
    });
    expect(onSaved).toHaveBeenCalledWith({
      banner_url: "https://cdn.example.com/banner.jpg",
      banner_fit: "cover",
      banner_position_y: 0,
      removed: false,
    });
  });

  it("permite quitar el banner guardado y limpia storage + BD", async () => {
    const onSaved = jest.fn();
    render(
      <TorneoExpressBannerManager
        torneoId="te-1"
        torneoNombre="Daamn The Last Shot"
        initialBannerUrl="https://cdn.example.com/banner.jpg"
        initialBannerFit="contain"
        initialBannerPositionY={50}
        onSaved={onSaved}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Quitar banner" }));
    await waitFor(() => {
      expect(mockUpdateBanner).toHaveBeenCalledWith("te-1", {
        banner_url: null,
        banner_fit: null,
        banner_position_y: null,
      });
    });
    expect(mockRemoveBanner).toHaveBeenCalledWith("https://cdn.example.com/banner.jpg");
    expect(onSaved).toHaveBeenCalledWith({
      banner_url: null,
      banner_fit: null,
      banner_position_y: null,
      removed: true,
    });
  });
});
