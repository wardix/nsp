import { expect, test, describe, afterEach, spyOn } from "bun:test";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { DocumentsTab } from "./DocumentsTab";
import { portalApi } from "../services/portalApi";
import type { LegalDocumentRow } from "@shared/types";

describe("DocumentsTab Component (#404)", () => {
  afterEach(() => {
    cleanup();
  });

  test("renders published AD/ART & SOP documents and filters by category", async () => {
    const sampleDocs: LegalDocumentRow[] = [
      {
        id: "doc-adart-1",
        category: "ad_art",
        subType: "ad_art",
        title: "AD & ART Koperasi 2026",
        documentNumber: "AD-01/2026",
        version: "v2.0",
        issuedDate: "2026-01-15",
        status: "Aktif",
        isMemberVisible: true,
        fileUrl: "/uploads/documents/adart.pdf",
        fileName: "adart.pdf",
        createdAt: "2026-01-15T00:00:00Z",
        updatedAt: "2026-01-15T00:00:00Z",
      },
    ];

    const getSpy = spyOn(portalApi, "get").mockResolvedValue({
      success: true,
      data: sampleDocs,
    });

    try {
      render(<DocumentsTab portalToken="member-token" />);

      await waitFor(() => {
        expect(screen.getByText("AD & ART Koperasi 2026")).toBeTruthy();
      });

      expect(screen.getByText("No: AD-01/2026")).toBeTruthy();
      expect(screen.getByText("v2.0")).toBeTruthy();
      expect(screen.getByText("Lihat / Unduh ↗")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "SOP" }));
      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledWith(
          "/api/v1/portal/documents?category=sop",
          expect.any(Object)
        );
      });
    } finally {
      getSpy.mockRestore();
    }
  });
});
