// One-page, ASCII-only PDF for the fixed summary above. Byte offsets equal string positions.
export function summaryPdf(markdown: string) {
  let y = 742;
  const lines = markdown.split("\n");
  if (lines.length > 58 || lines.some(s => s.length > 84 || /[^ -~]/.test(s))) throw new Error("Unsupported summary layout.");
  // Extended profile evidence adds fixed-vocabulary lines to the summary.
  const leading = lines.length > 48 ? 12 : lines.length > 42 ? 14 : 16;
  const stream = lines.map(line => {
    const heading = line.startsWith("#");
    const text = line.replace(/^#+ /, "").replace(/[\\()]/g, "\\$&");
    const row = "BT /F1 " + (heading ? (lines.length > 48 ? 12 : 15) : 10) + " Tf 54 " + y + " Td (" + text + ") Tj ET\n";
    y -= leading;
    return row;
  }).join("");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  objects.forEach((body,i) => {
    offsets.push(String(pdf.length).padStart(10,"0") + " 00000 n ");
    pdf += (i+1) + " 0 obj\n" + body + "\nendobj\n";
  });
  return pdf + "xref\n0 6\n" + offsets.join("\n") + "\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF\n";
}
