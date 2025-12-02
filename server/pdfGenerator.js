import PDFDocument from "pdfkit";
import path from "node:path";
import fs from "node:fs";

function generateHeader(doc) {
  doc
    .fontSize(20)
    .text("Laudo de Avaliação Veicular - snapAuto", { align: "center" });
  doc.moveDown(2);
}

function generateInfo(doc, evaluation) {
  doc.fontSize(12).font("Helvetica-Bold").text("ID da Avaliação:");
  doc.font("Helvetica").text(evaluation.id);
  doc.moveDown(0.5);
  doc.font("Helvetica-Bold").text("Data da Avaliação:");
  doc
    .font("Helvetica")
    .text(new Date(evaluation.completedAt).toLocaleString("pt-BR"));
  doc.moveDown(2);
}

function generateSummary(doc, result) {
  doc
    .fontSize(16)
    .font("Helvetica-Bold")
    .text("Resumo da Avaliação", { underline: true });
  doc.moveDown();

  const summaryY = doc.y;
  const column1X = 50;
  const column2X = 300;

  doc
    .fontSize(12)
    .font("Helvetica-Bold")
    .text("Status Legal: ", column1X, summaryY);
  doc.font("Helvetica").text(result.legal_status?.toUpperCase() || "N/A");

  doc.font("Helvetica-Bold").text("Pontuação Geral: ", column2X, summaryY);
  doc.font("Helvetica").text(`${result.overall_score || "N/A"} / 100`);

  doc.moveDown(0.5);
  doc.font("Helvetica-Bold").text("Estado de Conservação: ", column1X);
  doc.font("Helvetica").text(result.conservation_status || "N/A");
  doc.moveDown(2);
}

function generateScores(doc, result) {
  doc
    .fontSize(14)
    .font("Helvetica-Bold")
    .text("Pontuações por Categoria:", { underline: true });
  doc.moveDown(0.5);

  const scores = [
    { label: "Carroceria", score: result.bodywork_score },
    { label: "Pintura", score: result.paint_score },
    { label: "Vidros e Faróis", score: result.glass_lights_score },
    { label: "Pneus e Rodas", score: result.tires_wheels_score },
    { label: "Interior", score: result.interior_score },
  ];

  for (const { label, score } of scores) {
    if (score !== undefined && score !== null) {
      doc
        .fontSize(11)
        .font("Helvetica")
        .text(`- ${label}:`)
        .font("Helvetica-Bold")
        .text(`${score} / 100`, { align: "right" });
    }
  }
  doc.moveDown(2);
}

function generateListSection(doc, title, items) {
  if (items?.length > 0) {
    doc
      .fontSize(14)
      .font("Helvetica-Bold")
      .text(title, { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(11).font("Helvetica").list(items, {
      bulletRadius: 1.5,
      textIndent: 10,
      bulletIndent: 10,
    });
    doc.moveDown(2);
  }
}

function addFrameToDoc(doc, framePath, filename, reason) {
  if (fs.existsSync(framePath)) {
    const stats = fs.statSync(framePath);
    if (stats.size > 0) {
      if (doc.y > 600) doc.addPage();
      
      const imageBuffer = fs.readFileSync(framePath);
      doc.image(imageBuffer, { width: 450, align: "center" });
      doc.moveDown(0.5);
      
      doc.fontSize(9).font("Helvetica-Bold").text(filename, { align: "center" });
      doc.fontSize(9).font("Helvetica-Oblique").text(reason, { align: "center" });
      
      doc.moveDown(2);
    } else {
      doc.fontSize(9).font("Helvetica").text(`(Imagem encontrada, mas está vazia: ${filename})`, { align: "center" });
      doc.moveDown(2);
    }
  } else {
    doc.fontSize(9).font("Helvetica").text(`(Imagem não encontrada: ${filename})`, { align: "center" });
    doc.moveDown(2);
  }
}

function generateFrames(doc, evaluation, framesDir) {
  const { result, frames: evalFrames, id: evalId } = evaluation;
  if (!result.best_frames?.length) {
    return;
  }

  doc.addPage();
  doc
    .fontSize(14)
    .font("Helvetica-Bold")
    .text("Frames Relevantes:", { underline: true });
  doc.moveDown(1.5);

  for (const frame of result.best_frames) {
    if (frame.index === undefined || frame.index < 1 || frame.index > evalFrames.length) {
      continue;
    }

    const frameUrl = evalFrames[frame.index - 1];
    const filename = path.basename(frameUrl);
    const framePath = path.join(framesDir, evalId, filename);
    
    addFrameToDoc(doc, framePath, filename, frame.reason);
  }
}

function generateFooter(doc) {
  doc.y = 750;
  doc
    .fontSize(8)
    .font("Helvetica")
    .text("Laudo gerado por snapAuto", { align: "center" });
}

export function generateEvaluationPdf(evaluation, framesDir, stream) {
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(stream);

  generateHeader(doc);
  generateInfo(doc, evaluation);

  const { result } = evaluation;
  if (result) {
    generateSummary(doc, result);
    generateScores(doc, result);
    generateListSection(doc, "Danos Detectados:", result.damages_detected);
    generateListSection(doc, "Recomendações:", result.recommendations);
    generateFrames(doc, evaluation, framesDir);
  }

  generateFooter(doc);
  doc.end();
}
