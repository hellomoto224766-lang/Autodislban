import { readFile } from "node:fs/promises";

type CallRecord = {
  sid?: string;
  from?: string;
  to?: string;
  forwarded_from?: string;
  parent_call_sid?: string | null;
  direction?: string;
};

async function main() {
  const filePath = process.argv[2];

  if (!filePath) {
    console.error("Uso: npx tsx verificar.ts archivo.json");
    process.exit(1);
  }

  console.log("Leyendo archivo:", filePath);

  const text = await readFile(filePath, "utf8");

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  console.log("Líneas encontradas:", lines.length);

  const calls: CallRecord[] = [];

  for (let i = 0; i < lines.length; i++) {
    try {
      calls.push(JSON.parse(lines[i]) as CallRecord);
    } catch {
      console.error(`JSON inválido en la línea ${i + 1}`);
      process.exit(1);
    }
  }

  const destinations = [...new Set(calls.map((call) => call.to).filter(Boolean))];

  const allowedDestinations = new Set([
    "+525551694300",
    "+525551405600",
  ]);

  const unexpectedDestinations = calls.filter(
    (call) => call.to && !allowedDestinations.has(call.to)
  );

  const differentForwarding = calls.filter(
    (call) => call.forwarded_from !== call.to
  );

  const childCalls = calls.filter(
    (call) =>
      call.parent_call_sid !== null &&
      call.parent_call_sid !== undefined &&
      call.parent_call_sid !== ""
  );

  console.log("\n===== RESULTADO =====");
  console.log("Total de registros:", calls.length);
  console.log("Destinos encontrados:", destinations);
  console.log("Destinos inesperados:", unexpectedDestinations.length);
  console.log(
    "forwarded_from diferente de to:",
    differentForwarding.length
  );
  console.log("Llamadas hijas:", childCalls.length);

  if (unexpectedDestinations.length > 0) {
    console.log("\nDESTINOS INESPERADOS:");
    console.table(
      unexpectedDestinations.map((call) => ({
        sid: call.sid,
        from: call.from,
        to: call.to,
        start: call["start_time" as keyof CallRecord],
      }))
    );
  }
}

main().catch((error) => {
  console.error("\nERROR:", error.message);
  process.exit(1);
});
