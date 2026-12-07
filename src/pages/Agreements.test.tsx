import { expect, test, describe, afterEach, spyOn } from "bun:test";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import Agreements from "./Agreements";
import { AuthProvider } from "../contexts/AuthContext";
import * as apiModule from "../services/api";
import type { AgreementRow } from "@shared/types";

describe("Agreements Page (#404)", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  test("renders agreements table, template modal, create dialog, and delete confirm dialog", async () => {
    localStorage.setItem("token", "test-token");
    localStorage.setItem("role", "admin");

    const sampleAgreements: AgreementRow[] = [
      {
        id: "agr-1",
        agreementType: "PERJANJIAN_KERJASAMA",
        title: "Kerjasama Payroll Nusa",
        partyName: "PT Media Antar Nusa",
        letterId: "let-1",
        letterNumber: "001/KOP-SPK/XII/2026",
        startDate: "2026-12-01",
        endDate: "2027-12-01",
        amount: 50000000,
        status: "Aktif",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ];

    const getSpy = spyOn(apiModule.api, "get").mockResolvedValue(sampleAgreements);

    try {
      render(
        <AuthProvider>
          <Agreements />
        </AuthProvider>
      );

      await waitFor(() => {
        expect(screen.getByText("Kerjasama Payroll Nusa")).toBeTruthy();
      });
      expect(screen.getByText("PT Media Antar Nusa")).toBeTruthy();
      expect(screen.getByText(/001\/KOP-SPK\/XII\/2026/)).toBeTruthy();

      // Open template preview
      fireEvent.click(screen.getByRole("button", { name: "Template Akad" }));
      expect(screen.getByText(/Template Draft Akad/i)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Tutup" }));

      // Open delete confirm dialog
      fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
      expect(screen.getByText("Hapus Surat Perjanjian?")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Batal" }));

      // Open create dialog
      fireEvent.click(screen.getByRole("button", { name: "Buat Perjanjian" }));
      expect(screen.getByText("Buat Surat Perjanjian Baru")).toBeTruthy();
    } finally {
      getSpy.mockRestore();
    }
  });
});
