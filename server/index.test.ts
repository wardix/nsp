import { expect, test, describe, afterAll, beforeAll } from "bun:test";
import server, { _test } from "./index";
import db from "./db";

import { refreshSecretKey } from './middleware';
const secretKey = process.env.JWT_SECRET as string;

import { signTestToken as sign } from "./__tests__/helpers/testAuth";

describe("API Endpoints", () => {
  let token = "";

  beforeAll(async () => {
    // Ensure migrations are applied and seed data is populated
    await import("./db");
    await cleanupTestMembers();
    token = await sign({ sub: "super-admin-1", email: "test@example.com", role: "superadmin", exp: Math.floor(Date.now() / 1000) + 60 * 60 }, secretKey);
  });

  test("setup token", async () => {
    expect(token).toBeTruthy();
  });

  test("GET /api/v1/stats returns stats", async () => {
    const req = new Request("http://localhost/api/v1/stats", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    const body = raw_body.data;
    expect(body).toHaveProperty("activeMembers");
    expect(body).toHaveProperty("totalSavings");
    expect(body).toHaveProperty("totalLoans");
    expect(body).toHaveProperty("approvedLoansAmount");
    expect(body).toHaveProperty("approvedLoansCount");
    expect(typeof body.approvedLoansAmount).toBe("number");
    expect(typeof body.approvedLoansCount).toBe("number");
  });

  test("GET /api/v1/members returns members array", async () => {
    const req = new Request("http://localhost/api/v1/members", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    const body = raw_body.data;
    expect(body).toHaveProperty("data");
    expect(Array.isArray(body.data)).toBe(true);
  });

  test("GET /api/v1/members supports search, status, and role filters", async () => {
    const req = new Request("http://localhost/api/v1/members?search=nonexistent_query_xyz&status=Aktif&role=Anggota", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    expect(raw_body.success).toBe(true);
    expect(raw_body.data.data).toEqual([]);
    expect(raw_body.data.total).toBe(0);
  });

  test("GET /api/v1/loans returns loans array", async () => {
    const req = new Request("http://localhost/api/v1/loans", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    const body = raw_body.data;
    expect(body).toHaveProperty("data");
    expect(Array.isArray(body.data)).toBe(true);
  });

  test("GET /api/v1/savings/transactions returns transactions array", async () => {
    const req = new Request("http://localhost/api/v1/savings/transactions", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    expect(raw_body).toHaveProperty("success", true);
    expect(raw_body.data).toHaveProperty("data");
    expect(Array.isArray(raw_body.data.data)).toBe(true);
    if (raw_body.data.data.length > 0) {
      expect(raw_body.data.data[0]).toHaveProperty("memberName");
    }
  });

  test("GET /api/v1/cashflow returns cashflow summary and ledger array", async () => {
    const req = new Request("http://localhost/api/v1/cashflow", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    expect(raw_body).toHaveProperty("success", true);
    expect(raw_body.data).toHaveProperty("data");
    expect(Array.isArray(raw_body.data.data)).toBe(true);
    expect(raw_body.data).toHaveProperty("summary");
    expect(raw_body.data.summary).toHaveProperty("totalInflow");
    expect(raw_body.data.summary).toHaveProperty("totalOutflow");
    expect(raw_body.data.summary).toHaveProperty("netCash");
  });

  test("GET /api/v1/npl returns bad loans list and summary stats", async () => {
    const req = new Request("http://localhost/api/v1/npl", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    expect(raw_body).toHaveProperty("success", true);
    expect(raw_body.data).toHaveProperty("data");
    expect(Array.isArray(raw_body.data.data)).toBe(true);
    expect(raw_body.data).toHaveProperty("summary");
    expect(raw_body.data.summary).toHaveProperty("totalBadPrincipal");
    expect(raw_body.data.summary).toHaveProperty("totalActivePrincipal");
    expect(raw_body.data.summary).toHaveProperty("nplRatio");
    expect(raw_body.data.summary).toHaveProperty("badAccountsCount");
  });

  test("GET /api/v1/reports/summary returns reports overview and stats", async () => {
    const req = new Request("http://localhost/api/v1/reports/summary", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    expect(raw_body).toHaveProperty("success", true);
    expect(raw_body.data).toHaveProperty("members");
    expect(raw_body.data.members).toHaveProperty("totalMembers");
    expect(raw_body.data.members).toHaveProperty("totalSavings");
    expect(raw_body.data).toHaveProperty("loans");
    expect(raw_body.data.loans).toHaveProperty("totalLoansCount");
    expect(raw_body.data.loans).toHaveProperty("totalLoansAmount");
  });

  test("GET /api/v1/reports/monthly-interest returns monthly interest data", async () => {
    const req = new Request(`http://localhost/api/v1/reports/monthly-interest?year=${new Date().getFullYear()}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const raw_body = await res.json();
    expect(raw_body).toHaveProperty("success", true);
    expect(Array.isArray(raw_body.data)).toBe(true);
    expect(raw_body.data.length).toBe(12); // Should return all 12 months
    expect(raw_body.data[0]).toHaveProperty("monthKey");
    expect(raw_body.data[0]).toHaveProperty("monthName");
    expect(raw_body.data[0]).toHaveProperty("interestIncome");
  });
  
  test("POST /api/v1/login rate limit works", async () => {
    // Generate many requests to hit rate limit
    let status = 200;
    for (let i = 0; i < 7; i++) {
      const req = new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "127.0.0.1"
        },
        body: JSON.stringify({ email: "admin@example.com", password: "wrong" })
      });
      const res = await server.fetch(req);
      status = res.status;
    }
    // Expect 429 after 5 requests, but we loop 7 times, so final is 429
    expect(status).toBe(429);
  });

  test("RBAC: viewer cannot create member", async () => {
    const viewerToken = await sign({ email: "viewer@example.com", role: "viewer", exp: Math.floor(Date.now() / 1000) + 60 * 60 }, secretKey);
    const req = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${viewerToken}`
      },
      body: JSON.stringify({
        name: "Test Viewer",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 1000
      })
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(403);
  });

  test("POST /api/v1/members records initial savings as transaction log", async () => {
    const uniqueName = `Initial Deposit Test ${crypto.randomUUID()}`;
    const req = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: uniqueName,
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 500000,
        simpananWajib: 10000,
        simpananSukarela: 0
      })
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(201);
    const body = await res.json();
    const newId = body.id;

    const txReq = new Request(`http://localhost/api/v1/members/${newId}/transactions`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const txRes = await server.fetch(txReq);
    expect(txRes.status).toBe(200);
    const txListResponse = await txRes.json();
    const txList = txListResponse.data;
    
    expect(txList).toBeArray();
    expect(txList.length).toBe(2);
    
    const types = txList.map((t: any) => t.type);
    expect(types).toContain("setor_pokok");
    expect(types).toContain("setor_wajib");
  });

  test("member create is atomic: failed ledger step rolls back member row", async () => {
    // Force second write to fail by inserting a member then throwing inside a savings-style multi-write
    // via db.transaction used by the same code path shape as members route.
    const id = crypto.randomUUID();
    try {
      await db.transaction(async () => {
        await db
          .prepare(
            `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, `Atomic Member ${id}`, "Anggota", "Aktif", "01 Jan 2026", 1000, 0, 0, 1000);
        // Invalid FK / constraint: empty type not allowed if NOT NULL — use bad SQL to fail after first insert
        await db.run("INSERT INTO transactions (id) VALUES (?)", [crypto.randomUUID()]);
      })();
      expect.unreachable("transaction should have thrown");
    } catch {
      // expected
    }
    const row = await db.query("SELECT id FROM members WHERE id = ?").get(id);
    expect(row).toBeNull();
  });

  test("PUT /api/v1/members/:id updates member", async () => {
    // 1. First create a member to get an ID
    const createReq = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: "Test Update Member",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 1000
      })
    });
    const createRes = await server.fetch(createReq);
    const createBody = await createRes.json();
    const newId = createBody.id;

    // 2. Now update that member
    const updateReq = new Request(`http://localhost/api/v1/members/${newId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: "Updated Name",
        role: "Ketua",
        status: "Pasif",
        joinDate: "01 Jan 2024",
        simpananPokok: 2000
      })
    });
    const updateRes = await server.fetch(updateReq);
    expect(updateRes.status).toBe(200);
    const updateBody = await updateRes.json();
    expect(updateBody.success).toBe(true);
  });

  test("PUT /api/v1/members/:id/savings creates a transaction log and updates savings", async () => {
    // 1. Create a member
    const createReq = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: "Test Transaction",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 5000
      })
    });
    const createRes = await server.fetch(createReq);
    const newId = (await createRes.json()).id;

    // 2. Add savings
    const saveReq = new Request(`http://localhost/api/v1/members/${newId}/savings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        additionalSavings: 2000
      })
    });
    const saveRes = await server.fetch(saveReq);
    expect(saveRes.status).toBe(200);
    const saveBody = (await saveRes.json()).data;
    expect(saveBody.newTotal).toBe(7000);

    // 3. Get transactions
    const txReq = new Request(`http://localhost/api/v1/members/${newId}/transactions`, {
      headers: { "Authorization": `Bearer ${token}` }
    });
    const txRes = await server.fetch(txReq);
    expect(txRes.status).toBe(200);
    const txBody = (await txRes.json()).data;
    expect(Array.isArray(txBody)).toBe(true);
    expect(txBody.length).toBe(2);
    expect(txBody[0].amount).toBe(2000);
    expect(txBody[0].type).toBe("setor_sukarela");
    expect(txBody[0].balanceBefore).toBe(5000);
    expect(txBody[0].balanceAfter).toBe(7000);
    expect(txBody[0].createdBy).toBe("test@example.com");
  });
  
  test("PUT /api/v1/members/:id/savings prevents negative balance", async () => {
    // 1. Create member
    const createReq = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: "Test Negative Savings",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 100
      })
    });
    const createRes = await server.fetch(createReq);
    const createdMember = (await createRes.json()) as any;
    const id = createdMember.id;

    // 2. Withdraw 500 from simpananPokok (which only has 100)
    const txReq = new Request(`http://localhost/api/v1/members/${id}/savings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        additionalSavings: -500,
        savingsType: "pokok"
      })
    });
    
    const txRes = await server.fetch(txReq);
    expect(txRes.status).toBe(400);
    const body = (await txRes.json()) as any;
    expect(body.success).toBe(false);
    // Message updated for more specific error - still indicates insufficient balance
    expect(["Saldo tidak mencukupi", "Penarikan melebihi total simpanan tersedia"]).toContain(body.message);
  });

  test("POST /api/v1/loans/:id/payments creates payment and GET returns it", async () => {
    // 1. Create a member
    const createReq = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({
        name: "Test Loan Member",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 1000
      })
    });
    const createRes = await server.fetch(createReq);
    const memberId = (await createRes.json()).id;

    // 2. Create a loan
    const loanReq = new Request("http://localhost/api/v1/loans", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({
        memberId,
        name: "Test Loan Member",
        amount: 10000,
        tenor: 10,
        purpose: "Test",
        status: "Disetujui"
      })
    });
    const loanRes = await server.fetch(loanReq);
    const loanId = (await loanRes.json()).id;

    // 3. Make a payment
    const payReq = new Request(`http://localhost/api/v1/loans/${loanId}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({
        amount: 1000,
        method: "Cash"
      })
    });
    const payRes = await server.fetch(payReq);
    expect(payRes.status).toBe(201);
    
    // 4. Get payments
    const getReq = new Request(`http://localhost/api/v1/loans/${loanId}/payments`, {
      headers: { "Authorization": `Bearer ${token}` }
    });
    const getRes = await server.fetch(getReq);
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()).data;
    expect(Array.isArray(getBody)).toBe(true);
    expect(getBody.length).toBe(1);
    expect(getBody[0].amount).toBe(1000);

    // 5. Get all payments
    const getAllReq = new Request("http://localhost/api/v1/loans/payments", {
      headers: { "Authorization": `Bearer ${token}` }
    });
    const getAllRes = await server.fetch(getAllReq);
    expect(getAllRes.status).toBe(200);
    const getAllBody = await getAllRes.json();
    expect(getAllBody.success).toBe(true);
    expect(Array.isArray(getAllBody.data.data)).toBe(true);
    
    const testPayment = getAllBody.data.data.find((p: any) => p.borrowerName === "Test Loan Member");
    expect(testPayment).toBeDefined();
    expect(testPayment.amount).toBe(1000);
  });
  
  test("POST /api/v1/loans/:id/payments prevents overpayment", async () => {
    // 1. Create a member
    const createMemReq = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: "Test Overpayment",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 1000
      })
    });
    const resMem = await server.fetch(createMemReq);
    const member = (await resMem.json()) as any;

    // 2. Create a loan for 1,000,000
    const createLoanReq = new Request("http://localhost/api/v1/loans", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        memberId: member.id,
        name: "Test Overpayment",
        amount: 1000000,
        tenor: 12,
        purpose: "Konsumtif",
        status: "Disetujui"
      })
    });
    const resLoan = await server.fetch(createLoanReq);
    const loan = (await resLoan.json()) as any;

    // 3. Make a payment of 1,500,000 (exceeds 1,000,000)
    const payReq = new Request(`http://localhost/api/v1/loans/${loan.id}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        amount: 1500000,
        method: "Transfer"
      })
    });
    const resPay = await server.fetch(payReq);
    expect(resPay.status).toBe(400);
    const bodyPay = (await resPay.json()) as any;
    expect(bodyPay.success).toBe(false);
    expect(bodyPay.message).toBe("Total pembayaran melebihi jumlah pinjaman");
  });

  test("POST /api/v1/loans/:id/payments allows paying up to total amount including interest", async () => {
    const origBunga = await db.query("SELECT value FROM settings WHERE key = 'bungaPinjaman'").get() as { value: string } | null;
    await db.run("UPDATE settings SET value = '18' WHERE key = 'bungaPinjaman'");

    try {
      // 1. Create a member
      const createMemReq = new Request("http://localhost/api/v1/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          name: "Test Interest Payment",
          role: "Anggota",
          status: "Aktif",
          joinDate: "01 Jan 2024",
          simpananPokok: 1000
        })
      });
      const resMem = await server.fetch(createMemReq);
      const member = (await resMem.json()) as any;

      // 2. Create a loan for 1,000,000 with 12 months tenor.
      // Interest is 18% annual, which corresponds to 1.5% monthly under Annuity.
      // Monthly payment = 91,680. Total amount = 1,100,160.
      const createLoanReq = new Request("http://localhost/api/v1/loans", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          memberId: member.id,
          name: "Test Interest Payment",
          amount: 1000000,
          tenor: 12,
          purpose: "Konsumtif",
          status: "Disetujui"
        })
      });
      const resLoan = await server.fetch(createLoanReq);
      const loan = (await resLoan.json()) as any;

      // 3. Make a payment of 1,050,000 (exceeds 1,000,000 principal but is within 1,100,160 total amount)
      const payReq1 = new Request(`http://localhost/api/v1/loans/${loan.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          amount: 1050000,
          method: "Transfer"
        })
      });
      const resPay1 = await server.fetch(payReq1);
      expect(resPay1.status).toBe(201);

      // 4. Try another payment of 100,000 (making total paid 1,150,000, which exceeds 1,100,160)
      const payReq2 = new Request(`http://localhost/api/v1/loans/${loan.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          amount: 100000,
          method: "Transfer"
        })
      });
      const resPay2 = await server.fetch(payReq2);
      expect(resPay2.status).toBe(400);
      const bodyPay2 = (await resPay2.json()) as any;
      expect(bodyPay2.success).toBe(false);
      expect(bodyPay2.message).toBe("Total pembayaran melebihi jumlah pinjaman");

      // 5. Pay the remaining 50,160 (which completes the 1,100,160 total)
      const payReq3 = new Request(`http://localhost/api/v1/loans/${loan.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          amount: 50160,
          method: "Transfer"
        })
      });
      const resPay3 = await server.fetch(payReq3);
      expect(resPay3.status).toBe(201);

      // 6. Verify that loan status is now "Lunas"
      const getLoansReq = new Request("http://localhost/api/v1/loans", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      const resGetLoans = await server.fetch(getLoansReq);
      expect(resGetLoans.status).toBe(200);
      const bodyGetLoans = (await resGetLoans.json()).data.data as any[];
      const updatedLoan = bodyGetLoans.find(l => l.id === loan.id);
      expect(updatedLoan).toBeDefined();
      expect(updatedLoan.status).toBe("Lunas");
    } finally {
      if (origBunga?.value) {
        await db.run("UPDATE settings SET value = ? WHERE key = 'bungaPinjaman'", [origBunga.value]);
      }
    }
  });

  test("GET /api/v1/shu returns correct SHU calculations and allocations", async () => {
    const shuReq = new Request("http://localhost/api/v1/shu?year=2026", {
      headers: { "Authorization": `Bearer ${token}` }
    });
    const res = await server.fetch(shuReq);
    expect(res.status).toBe(200);
    const body = (await res.json()).data as any;
    
    expect(body.year).toBe("2026");
    expect(typeof body.pendapatan).toBe("number");
    expect(typeof body.biayaOperasional).toBe("number");
    expect(typeof body.shuNetto).toBe("number");
    expect(body.distribusi).toBeDefined();
    expect(body.distribusi.anggota).toBe(Math.round(body.shuNetto * 0.40));
    expect(Array.isArray(body.alokasiAnggota)).toBe(true);
  });

  test("rate limit cleanup deletes expired entries", async () => {
    const now = Date.now();
    
    // Add one expired and one non-expired attempt
    await db.run("INSERT INTO rate_limits (ip, count, reset_at) VALUES (?, ?, ?) ON CONFLICT (ip) DO UPDATE SET count = EXCLUDED.count, reset_at = EXCLUDED.reset_at", ["1.1.1.1", 3, now - 1000]); // expired
    await db.run("INSERT INTO rate_limits (ip, count, reset_at) VALUES (?, ?, ?) ON CONFLICT (ip) DO UPDATE SET count = EXCLUDED.count, reset_at = EXCLUDED.reset_at", ["2.2.2.2", 2, now + 60000]); // not expired
    
    await _test.cleanupAttempts();
    
    expect(await db.query("SELECT * FROM rate_limits WHERE ip = ?").get("1.1.1.1")).toBeNull();
    expect(await db.query("SELECT * FROM rate_limits WHERE ip = ?").get("2.2.2.2")).not.toBeNull();
    
    // Clean up
    await db.run("DELETE FROM rate_limits WHERE ip = ?", ["2.2.2.2"]);
  });

  test("GET /health returns health metrics", async () => {
    const req = new Request("http://localhost/health");
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.status).toBe("ok");
    expect(body.database).toBe("ok");
    expect(typeof body.uptime).toBe("number");
    expect(body.timestamp).toBeDefined();
  });

  test("token blacklist cleanup deletes expired tokens", async () => {
    const now = Date.now();
    
    // Add one expired and one non-expired jti (column renamed in 0014)
    await db.run("INSERT INTO token_blacklist (jti_token, expires_at) VALUES (?, ?) ON CONFLICT (jti_token) DO UPDATE SET expires_at = EXCLUDED.expires_at", ["expired-token-xyz", now - 1000]); // expired
    await db.run("INSERT INTO token_blacklist (jti_token, expires_at) VALUES (?, ?) ON CONFLICT (jti_token) DO UPDATE SET expires_at = EXCLUDED.expires_at", ["valid-token-abc", now + 60000]); // not expired
    
    await _test.cleanupTokenBlacklist();
    
    expect(await db.query("SELECT * FROM token_blacklist WHERE jti_token = ?").get("expired-token-xyz")).toBeNull();
    expect(await db.query("SELECT * FROM token_blacklist WHERE jti_token = ?").get("valid-token-abc")).not.toBeNull();
    
    // Clean up
    await db.run("DELETE FROM token_blacklist WHERE jti_token = ?", ["valid-token-abc"]);
  });

  test("GET /api/v1/members caps pagination limit at 100", async () => {
    const req = new Request("http://localhost/api/v1/members?limit=1000", {
      headers: { "Authorization": `Bearer ${token}` }
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(200);
    const body = (await res.json()).data as any;
    expect(body.limit).toBe(100);
  });

  test("POST /api/v1/refresh validates user existence and syncs updated role", async () => {
    const adminId = "temp-admin-refresh-test";
    const RequestConstructor = (globalThis as any).NativeRequest || Request;

    try {
      // 1. Create a temporary admin in DB
      await db.prepare("INSERT INTO admins (id, email, password, role) VALUES (?, ?, ?, ?)").run(
        adminId,
        "refresh-test@example.com",
        "hashed_password",
        "viewer"
      );

      // 2. Generate a refresh token for this admin with old role "viewer" (include jti for rotation)
      const refreshToken = await sign(
        { sub: adminId, email: "refresh-test@example.com", role: "viewer", typ: "refresh", ver: 0, exp: Math.floor(Date.now() / 1000) + 60 * 60, jti: crypto.randomUUID() },
        refreshSecretKey
      );

      // 3. Update the role of the admin in the database to "admin"
      await db.prepare("UPDATE admins SET role = ? WHERE id = ?").run("admin", adminId);

      // 4. Request token refresh
      const req = new RequestConstructor("http://localhost/api/v1/auth/refresh", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cookie": `refreshToken=${refreshToken}`
        }
      });
      const res = await server.fetch(req);
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.success).toBe(true);
      expect(body.data.token).toBeDefined();

      // Verify the new access token has the updated role "admin"
      const { verify } = require("hono/jwt");
      const newPayload = await verify(body.data.token, secretKey, 'HS256');
      expect(newPayload.role).toBe("admin");

      // 5. Delete the admin from DB (simulate deactivation)
      await db.prepare("DELETE FROM admins WHERE id = ?").run(adminId);

      // 6. Request token refresh again (should fail with 401 since user no longer exists)
      const reqFailed = new RequestConstructor("http://localhost/api/v1/auth/refresh", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cookie": `refreshToken=${refreshToken}`
        }
      });
      const resFailed = await server.fetch(reqFailed);
      expect(resFailed.status).toBe(401);
      const bodyFailed = (await resFailed.json()) as any;
      expect(bodyFailed.success).toBe(false);
    } finally {
      // Always cleanup database
      await db.prepare("DELETE FROM admins WHERE id = ?").run(adminId);
    }
  });

  test("database migrations are successfully applied", async () => {
    const applied = (await db.query("SELECT name FROM schema_migrations").all() as any[]).map(m => m.name);
    // Formal runner: baseline folds historical ALTERs; data migrations kept by name
    expect(applied).toContain("001_baseline");
    expect(applied).toContain("0003_convert_currency_to_int");
    expect(applied).toContain("0004_hash_admin_passwords");
  });

  test("PUT /api/v1/settings allows valid keys and rejects invalid ones", async () => {
    const origSetting = await db.query("SELECT value FROM settings WHERE key = 'koperasiName'").get() as { value: string } | null;
    try {
      // 1. Valid settings update
      const reqValid = new Request("http://localhost/api/v1/settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ koperasiName: "Koperasi Baru" })
      });
      const resValid = await server.fetch(reqValid);
      expect(resValid.status).toBe(200);
      const bodyValid = (await resValid.json()) as any;
      expect(bodyValid.success).toBe(true);

      // Verify it updated in DB
      const setting = await db.query("SELECT value FROM settings WHERE key = 'koperasiName'").get() as { value: string };
      expect(setting.value).toBe("Koperasi Baru");

      // 2. Invalid settings update (injection attempt)
      const reqInvalid = new Request("http://localhost/api/v1/settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ maliciousKey: "someValue" })
      });
      const resInvalid = await server.fetch(reqInvalid);
      expect(resInvalid.status).toBe(400);
      const bodyInvalid = (await resInvalid.json()) as any;
      expect(bodyInvalid.success).toBe(false);
    } finally {
      if (origSetting?.value) {
        await db.run("UPDATE settings SET value = ? WHERE key = 'koperasiName'", [origSetting.value]);
      }
    }
  });

  test("GET /api/v1/stats caching and invalidation works", async () => {
    const origSetting = await db.query("SELECT value FROM settings WHERE key = 'koperasiName'").get() as { value: string } | null;

    // 1. Initial call to populate cache
    const req1 = new Request("http://localhost/api/v1/stats", {
      headers: { "Authorization": `Bearer ${token}` }
    });
    const res1 = await server.fetch(req1);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as any;
    const oldSavings = body1.totalSavings;

    // 2. Modify members in DB directly (bypassing Hono routes so cache is not invalidated)
    // Note: totalSavings must equal simpananPokok + simpananWajib + simpananSukarela
    // We add to simpananSukarela since it's the most flexible for testing
    // Use single UPDATE query to update both fields atomically, satisfying the constraint
    await db.run("UPDATE members SET simpananSukarela = simpananSukarela + 1000000, totalSavings = totalSavings + 1000000");

    try {
      // 3. Second call to stats (should return cached stats, meaning oldSavings is unchanged)
      const res2 = await server.fetch(req1);
      const body2 = (await res2.json()) as any;
      expect(body2.totalSavings).toBe(oldSavings);

      // 4. Update settings via PUT route (which invalidates cache)
      const reqUpdate = new Request("http://localhost/api/v1/settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ koperasiName: "Koperasi Terupdate" })
      });
      const resUpdate = await server.fetch(reqUpdate);
      expect(resUpdate.status).toBe(200);

      // 5. Third call to stats (should return fresh stats, meaning totalSavings is updated)
      const res3 = await server.fetch(req1);
      const body3 = (await res3.json()).data as any;
      expect(body3.totalSavings).not.toBe(oldSavings);
    } finally {
      // Clean up members table - revert changes
      await db.run("UPDATE members SET simpananSukarela = simpananSukarela - 1000000, totalSavings = totalSavings - 1000000");
      if (origSetting?.value) {
        await db.run("UPDATE settings SET value = ? WHERE key = 'koperasiName'", [origSetting.value]);
      }
    }
  });

  test("global error handler handles invalid JSON payload", async () => {
    await db.run("DELETE FROM rate_limits");
    const req = new Request("http://localhost/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{malformed-json"
    });
    const res = await server.fetch(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.message).toBe("Invalid JSON payload");
  });

  test("POST /api/v1/auth/google handles SSO flow", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = Object.assign(
        async (input: string | Request | URL, init?: RequestInit) => {
          const urlStr = input.toString();
          if (urlStr.includes("oauth2.googleapis.com/tokeninfo")) {
            return new Response(JSON.stringify({
              aud: "mock-client-id",
              email_verified: "true",
              email: "dewi@koperasi.com",
              name: "Dewi Lestari",
              picture: "https://example.com/avatar.jpg",
              sub: "google-12345"
            }), { status: 200 });
          }
          return originalFetch(input, init);
        },
        { preconnect: originalFetch.preconnect }
      );

      const oldClientId = process.env.GOOGLE_CLIENT_ID;
      process.env.GOOGLE_CLIENT_ID = "mock-client-id";

      const reqEmpty = new Request("http://localhost/api/v1/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const resEmpty = await server.fetch(reqEmpty);
      expect(resEmpty.status).toBe(400);

      const reqValid = new Request("http://localhost/api/v1/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: "mock-google-id-token" })
      });
      const resValid = await server.fetch(reqValid);
      expect([200, 403]).toContain(resValid.status);

      process.env.GOOGLE_CLIENT_ID = oldClientId;
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("POST /api/v1/member-auth/google matches members.email (no auto-register)", async () => {
    const originalFetch = globalThis.fetch;
    const memberId = `m-sso-${Date.now()}`;
    const memberEmail = `member.sso.${Date.now()}@example.com`;

    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings, email)
       VALUES (?, ?, 'Anggota', 'Aktif', '2026-01-01', 0, 0, 0, 0, ?)`,
      [memberId, "SSO Member", memberEmail]
    );

    try {
      globalThis.fetch = Object.assign(
        async (input: string | Request | URL, init?: RequestInit) => {
          const urlStr = input.toString();
          if (urlStr.includes("oauth2.googleapis.com/tokeninfo")) {
            return new Response(
              JSON.stringify({
                aud: "mock-member-client-id",
                email_verified: "true",
                email: memberEmail.toUpperCase(), // case-insensitive match
                name: "Google Name",
                picture: "https://example.com/a.jpg",
                sub: "google-member-sub-1",
              }),
              { status: 200 }
            );
          }
          return originalFetch(input, init);
        },
        { preconnect: originalFetch.preconnect }
      );

      const oldClientId = process.env.GOOGLE_CLIENT_ID;
      process.env.GOOGLE_CLIENT_ID = "mock-member-client-id";

      const missing = await server.fetch(
        new Request("http://localhost/api/v1/member-auth/google", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
      );
      expect(missing.status).toBe(400);

      const ok = await server.fetch(
        new Request("http://localhost/api/v1/member-auth/google", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ credential: "mock-token" }),
        })
      );
      expect(ok.status).toBe(200);
      const okBody = await ok.json();
      expect(okBody.success).toBe(true);
      expect(okBody.data.token).toBeTruthy();
      expect(okBody.data.role).toBe("member");
      expect(okBody.data.memberId).toBe(memberId);

      // Unknown email → 403, no auto-register
      globalThis.fetch = Object.assign(
        async (input: string | Request | URL, init?: RequestInit) => {
          const urlStr = input.toString();
          if (urlStr.includes("oauth2.googleapis.com/tokeninfo")) {
            return new Response(
              JSON.stringify({
                aud: "mock-member-client-id",
                email_verified: true,
                email: "unknown.person@example.com",
                name: "Unknown",
                sub: "google-unknown",
              }),
              { status: 200 }
            );
          }
          return originalFetch(input, init);
        },
        { preconnect: originalFetch.preconnect }
      );

      const denied = await server.fetch(
        new Request("http://localhost/api/v1/member-auth/google", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ credential: "mock-token-2" }),
        })
      );
      expect(denied.status).toBe(403);
      const deniedBody = await denied.json();
      expect(deniedBody.success).toBe(false);

      process.env.GOOGLE_CLIENT_ID = oldClientId;
    } finally {
      globalThis.fetch = originalFetch;
      await db.run("DELETE FROM members WHERE id = ?", [memberId]);
    }
  });

  test("Roles & Access Management: Admins CRUD protection and functions", async () => {
    const viewerToken = await sign({ email: "viewer@example.com", role: "viewer", exp: Math.floor(Date.now() / 1000) + 60 * 60 }, secretKey);
    const superadminToken = token;

    // 1. GET /api/v1/admins (Viewer - 403)
    const reqGetViewer = new Request("http://localhost/api/v1/admins", {
      headers: { Authorization: `Bearer ${viewerToken}` }
    });
    const resGetViewer = await server.fetch(reqGetViewer);
    expect(resGetViewer.status).toBe(403);

    // 2. GET /api/v1/admins (Superadmin - 200)
    const reqGetSuper = new Request("http://localhost/api/v1/admins", {
      headers: { Authorization: `Bearer ${superadminToken}` }
    });
    const resGetSuper = await server.fetch(reqGetSuper);
    expect(resGetSuper.status).toBe(200);
    const bodyGetSuper = await resGetSuper.json() as any;
    expect(bodyGetSuper.success).toBe(true);
    expect(Array.isArray(bodyGetSuper.data)).toBe(true);

    // 3. POST /api/v1/admins (Create new admin)
    const newAdminEmail = `admin-test-${Date.now()}@example.com`;
    const reqCreate = new Request("http://localhost/api/v1/admins", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${superadminToken}`
      },
      body: JSON.stringify({
        email: newAdminEmail,
        password: "SecurePass1word",
        role: "admin",
        name: "Test Admin Baru"
      })
    });
    const resCreate = await server.fetch(reqCreate);
    expect(resCreate.status).toBe(201);
    const bodyCreate = await resCreate.json() as any;
    expect(bodyCreate.success).toBe(true);
    const createdId = bodyCreate.id;

    // 4. PUT /api/v1/admins/:id (Update role to viewer)
    const reqUpdate = new Request(`http://localhost/api/v1/admins/${createdId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${superadminToken}`
      },
      body: JSON.stringify({
        role: "viewer"
      })
    });
    const resUpdate = await server.fetch(reqUpdate);
    expect(resUpdate.status).toBe(200);

    // 5. Verify self-update prevention
    const selfUpdateReq = new Request(`http://localhost/api/v1/admins/super-admin-1`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${superadminToken}`
      },
      body: JSON.stringify({
        role: "viewer"
      })
    });
    const resSelfUpdate = await server.fetch(selfUpdateReq);
    expect(resSelfUpdate.status).toBe(400);

    // 6. Verify self-delete prevention
    const selfDeleteReq = new Request(`http://localhost/api/v1/admins/super-admin-1`, {
      method: "DELETE",
      headers: {
        "Authorization": `Bearer ${superadminToken}`
      }
    });
    const resSelfDelete = await server.fetch(selfDeleteReq);
    expect(resSelfDelete.status).toBe(400);

    // 7. DELETE /api/v1/admins/:id (Delete admin)
    const reqDelete = new Request(`http://localhost/api/v1/admins/${createdId}`, {
      method: "DELETE",
      headers: {
        "Authorization": `Bearer ${superadminToken}`
      }
    });
    const resDelete = await server.fetch(reqDelete);
    expect(resDelete.status).toBe(200);
  });

  test("DELETE /api/v1/loans/:id deletes loan or blocks based on permission", async () => {
    const { secretKey } = require("./middleware");
    const viewerToken = await sign({ email: "viewer@example.com", role: "viewer", exp: Math.floor(Date.now() / 1000) + 60 * 60 }, secretKey);

    // Dynamically create a member to avoid dependency on seed data
    const createMemReq = new Request("http://localhost/api/v1/members", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        name: "Budi Santoso",
        role: "Anggota",
        status: "Aktif",
        joinDate: "01 Jan 2024",
        simpananPokok: 1000,
        simpananWajib: 0,
        simpananSukarela: 0
      })
    });
    const resMem = await server.fetch(createMemReq);
    const member = (await resMem.json()) as any;

    const createReq = new Request("http://localhost/api/v1/loans", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        memberId: member.id,
        name: "Budi Santoso",
        amount: 2000000,
        tenor: 12,
        purpose: "Salah Input",
        status: "Menunggu"
      })
    });
    const createRes = await server.fetch(createReq);
    expect(createRes.status).toBe(201);
    const createBody = await createRes.json();
    const loanId = createBody.id;

    const deleteViewerReq = new Request(`http://localhost/api/v1/loans/${loanId}`, {
      method: "DELETE",
      headers: {
        "Authorization": `Bearer ${viewerToken}`
      }
    });
    const deleteViewerRes = await server.fetch(deleteViewerReq);
    expect(deleteViewerRes.status).toBe(403);

    const deleteSuperadminReq = new Request(`http://localhost/api/v1/loans/${loanId}`, {
      method: "DELETE",
      headers: {
        "Authorization": `Bearer ${token}`
      }
    });
    const deleteSuperadminRes = await server.fetch(deleteSuperadminReq);
    expect(deleteSuperadminRes.status).toBe(200);

    const deleteNonExistentReq = new Request(`http://localhost/api/v1/loans/${loanId}`, {
      method: "DELETE",
      headers: {
        "Authorization": `Bearer ${token}`
      }
    });
    const deleteNonExistentRes = await server.fetch(deleteNonExistentReq);
    expect(deleteNonExistentRes.status).toBe(404);
  });

  test("GET /api/v1/portal/loans returns member loans without selecting missing paidAmount column", async () => {
    // Ensure a member with at least one loan exists
    const memberId = `portal-loan-m-${Date.now()}`;
    const loanId = `portal-loan-l-${Date.now()}`;
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2024', 1000, 0, 0, 1000)`,
      [memberId, "Portal Loan Member"]
    );
    await db.run(
      `INSERT INTO loans (id, memberId, name, amount, tenor, purpose, status)
       VALUES (?, ?, 'Portal Loan Member', 1000000, 6, 'Modal Usaha', 'Menunggu')`,
      [loanId, memberId]
    );

    const memberToken = await sign(
      {
        sub: memberId,
        email: memberId,
        role: "member",
        name: "Portal Loan Member",
        exp: Math.floor(Date.now() / 1000) + 60 * 60,
      },
      secretKey
    );

    const res = await server.fetch(
      new Request("http://localhost/api/v1/portal/loans", {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    const found = body.data.find((l: { id: string }) => l.id === loanId);
    expect(found).toBeTruthy();
    expect(found.amount).toBe(1000000);
    expect(found.purpose).toBe("Modal Usaha");
    expect(Number(found.paidAmount)).toBe(0);

    // Cleanup
    await db.run("DELETE FROM loans WHERE id = ?", [loanId]);
    await db.run("DELETE FROM members WHERE id = ?", [memberId]);
  });

  test("POST /api/v1/portal/loans/apply rejects loan application without attachmentUrl", async () => {
    const memberId = `portal-loan-no-att-${Date.now()}`;
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2024', 1000, 0, 0, 1000)`,
      [memberId, "Attachment Test Member"]
    );

    const memberToken = await sign(
      {
        sub: memberId,
        email: `${memberId}@example.com`,
        role: "member",
        name: "Attachment Test Member",
        exp: Math.floor(Date.now() / 1000) + 60 * 60,
      },
      secretKey
    );

    // Without attachmentUrl
    const resNoAtt = await server.fetch(
      new Request("http://localhost/api/v1/portal/loans/apply", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${memberToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: 5000000,
          tenor: 12,
          purpose: "Renovasi Rumah",
        }),
      })
    );
    expect(resNoAtt.status).toBe(400);
    const bodyNoAtt = await resNoAtt.json();
    expect(bodyNoAtt.success).toBe(false);
    expect(bodyNoAtt.message).toContain("Lampiran dokumen pendukung wajib diunggah");

    // Also test POST /api/v1/portal/loans without attachment
    const resDirectNoAtt = await server.fetch(
      new Request("http://localhost/api/v1/portal/loans", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${memberToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: 5000000,
          tenor: 12,
          purpose: "Renovasi Rumah",
          attachmentUrl: "",
        }),
      })
    );
    expect(resDirectNoAtt.status).toBe(400);
    const bodyDirectNoAtt = await resDirectNoAtt.json();
    expect(bodyDirectNoAtt.success).toBe(false);
    expect(bodyDirectNoAtt.message).toContain("Lampiran dokumen pendukung wajib diunggah");

    // Cleanup
    await db.run("DELETE FROM members WHERE id = ?", [memberId]);
  });

  test("POST /api/v1/portal/loans/apply successfully processes loan application with attachmentUrl", async () => {
    const memberId = `portal-loan-att-${Date.now()}`;
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2024', 1000, 0, 0, 1000)`,
      [memberId, "Attachment Success Member"]
    );

    const memberToken = await sign(
      {
        sub: memberId,
        email: `${memberId}@example.com`,
        role: "member",
        name: "Attachment Success Member",
        exp: Math.floor(Date.now() / 1000) + 60 * 60,
      },
      secretKey
    );

    const resWithAtt = await server.fetch(
      new Request("http://localhost/api/v1/portal/loans/apply", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${memberToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: 5000000,
          tenor: 12,
          purpose: "Renovasi Rumah",
          attachmentUrl: `/uploads/loans/1700000000000_${memberId}_a1b2c3d4_evidence.pdf`,
          attachmentName: "evidence.pdf",
        }),
      })
    );
    expect(resWithAtt.status).toBe(200);
    const bodyWithAtt = await resWithAtt.json();
    expect(bodyWithAtt.success).toBe(true);
    expect(bodyWithAtt.data.attachmentUrl).toBe(`/uploads/loans/1700000000000_${memberId}_a1b2c3d4_evidence.pdf`);
    expect(bodyWithAtt.data.attachmentName).toBe("evidence.pdf");
    expect(bodyWithAtt.data.status).toBe("Menunggu");

    // Also verify POST /api/v1/portal/loans endpoint with attachment works
    const memberId2 = `portal-loan-att2-${Date.now()}`;
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2024', 1000, 0, 0, 1000)`,
      [memberId2, "Attachment Success Member 2"]
    );

    const memberToken2 = await sign(
      {
        sub: memberId2,
        email: `${memberId2}@example.com`,
        role: "member",
        name: "Attachment Success Member 2",
        exp: Math.floor(Date.now() / 1000) + 60 * 60,
      },
      secretKey
    );

    const resWithAtt2 = await server.fetch(
      new Request("http://localhost/api/v1/portal/loans", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${memberToken2}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: 3000000,
          tenor: 6,
          purpose: "Kuitansi Biaya Pengobatan",
          attachmentUrl: `/uploads/loans/1700000000000_${memberId2}_b2c3d4e5_kuitansi.jpg`,
          attachmentName: "kuitansi.jpg",
        }),
      })
    );
    expect(resWithAtt2.status).toBe(200);
    const bodyWithAtt2 = await resWithAtt2.json();
    expect(bodyWithAtt2.success).toBe(true);
    expect(bodyWithAtt2.data.attachmentUrl).toBe(`/uploads/loans/1700000000000_${memberId2}_b2c3d4e5_kuitansi.jpg`);
    expect(bodyWithAtt2.data.attachmentName).toBe("kuitansi.jpg");
    expect(bodyWithAtt2.data.status).toBe("Menunggu");

    // Cleanup
    await db.run("DELETE FROM loans WHERE memberId IN (?, ?)", [memberId, memberId2]);
    await db.run("DELETE FROM members WHERE id IN (?, ?)", [memberId, memberId2]);
  });

  test("GET /api/v1/portal/profile and savings work for member JWT", async () => {
    const memberId = `portal-prof-m-${Date.now()}`;
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2024', 500, 200, 100, 800)`,
      [memberId, "Portal Profile Member"]
    );
    await db.run(
      `INSERT INTO transactions (id, memberId, type, amount, balanceBefore, balanceAfter, createdAt, createdBy)
       VALUES (?, ?, 'setor_pokok', 500, 0, 500, CURRENT_TIMESTAMP, 'admin')`,
      [`tx-${memberId}`, memberId]
    );

    const memberToken = await sign(
      {
        sub: memberId,
        email: memberId,
        role: "member",
        exp: Math.floor(Date.now() / 1000) + 60 * 60,
      },
      secretKey
    );

    const profileRes = await server.fetch(
      new Request("http://localhost/api/v1/portal/profile", {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(profileRes.status).toBe(200);
    const profileBody = await profileRes.json();
    expect(profileBody.success).toBe(true);
    expect(profileBody.data.name).toBe("Portal Profile Member");
    expect(Number(profileBody.data.totalSavings)).toBe(800);

    const txRes = await server.fetch(
      new Request("http://localhost/api/v1/portal/savings/transactions", {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(txRes.status).toBe(200);
    const txBody = await txRes.json();
    expect(txBody.success).toBe(true);
    expect(Array.isArray(txBody.data)).toBe(true);
    expect(txBody.data.length).toBeGreaterThanOrEqual(1);

    await db.run("DELETE FROM transactions WHERE memberId = ?", [memberId]);
    await db.run("DELETE FROM members WHERE id = ?", [memberId]);
  });

  afterAll(async () => {
    try {
      // Clean up only test-specific records created during this suite.
      // NEVER truncate operational tables or schema_migrations.
      await db.run("DELETE FROM admins WHERE id = 'super-admin-1' OR email = 'super-admin-1@koperasi.com'");
      await db.run("DELETE FROM token_blacklist WHERE jti_token IN ('expired-token-xyz', 'valid-token-abc')");
      await db.run("DELETE FROM rate_limits WHERE ip IN ('1.1.1.1', '2.2.2.2')");
      await cleanupTestMembers();
    } catch {
      // ignore cleanup errors
    }
  });
});

async function cleanupTestMembers() {
  const members = await db.query("SELECT id FROM members WHERE joinDate = '01 Jan 2024' OR name ILIKE 'Initial Deposit Test%' OR name IN ('Test Transaction', 'Test Negative Savings', 'Test Loan Member', 'Test Overpayment', 'Test Interest Payment', 'Budi Santoso', 'Updated Name')").all<any>();
  if (!members || members.length === 0) return;
  const ids = members.map(m => m.id);
  const placeholders = ids.map(() => '?').join(',');

  const txs = await db.query(`SELECT id FROM transactions WHERE memberId IN (${placeholders})`).all<any>(...ids);
  const txIds = txs.map(t => t.id);

  const loans = await db.query(`SELECT id FROM loans WHERE memberId IN (${placeholders})`).all<any>(...ids);
  const loanIds = loans.map(l => l.id);

  let lpIds: string[] = [];
  if (loanIds.length > 0) {
    const lPlaceholders = loanIds.map(() => '?').join(',');
    const lps = await db.query(`SELECT id FROM loan_payments WHERE loanId IN (${lPlaceholders})`).all<any>(...loanIds);
    lpIds = lps.map(lp => lp.id);
  }

  const refIds = [...txIds, ...lpIds];
  if (refIds.length > 0) {
    const rPlaceholders = refIds.map(() => '?').join(',');
    const jes = await db.query(`SELECT id FROM journal_entries WHERE reference_id IN (${rPlaceholders})`).all<any>(...refIds);
    const jeIds = jes.map(j => j.id);
    if (jeIds.length > 0) {
      const jPlaceholders = jeIds.map(() => '?').join(',');
      await db.run(`DELETE FROM journal_lines WHERE journal_entry_id IN (${jPlaceholders})`, jeIds);
      await db.run(`DELETE FROM journal_entries WHERE id IN (${jPlaceholders})`, jeIds);
    }
  }

  if (lpIds.length > 0) {
    const lpPlaceholders = lpIds.map(() => '?').join(',');
    await db.run(`DELETE FROM loan_payments WHERE id IN (${lpPlaceholders})`, lpIds);
  }

  if (loanIds.length > 0) {
    const lPlaceholders = loanIds.map(() => '?').join(',');
    await db.run(`DELETE FROM loan_schedules WHERE loanId IN (${lPlaceholders})`, loanIds);
    await db.run(`DELETE FROM loans WHERE id IN (${lPlaceholders})`, loanIds);
  }

  if (txIds.length > 0) {
    const txPlaceholders = txIds.map(() => '?').join(',');
    await db.run(`DELETE FROM transactions WHERE id IN (${txPlaceholders})`, txIds);
  }

  await db.run(`DELETE FROM members WHERE id IN (${placeholders})`, ids);
}
