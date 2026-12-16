// Read-only Google Sheets access with a service account (GOOGLE_APPLICATION_CREDENTIALS).
const { GoogleAuth } = require("google-auth-library");

const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"] });

async function fetchGrid(spreadsheetId, sheet) {
  const client = await auth.getClient();
  const query = new URLSearchParams({
    ranges: `'${sheet.replace(/'/g, "''")}'`,
    fields: "sheets.data.rowData.values(effectiveValue,formattedValue,effectiveFormat.numberFormat.type)",
  });
  try {
    const { data } = await client.request({ url: `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?${query}` });
    return (data.sheets?.[0]?.data?.[0]?.rowData || []).map(r => r.values || []);
  } catch (e) {
    throw new Error(`Cannot read "${sheet}" in spreadsheet ${spreadsheetId}: ${e.message}`);
  }
}

module.exports = { fetchGrid };
