import PDFDocument from 'pdfkit'

export function generateEvaluationPdf(evaluation, stream) {
  const doc = new PDFDocument({ margin: 50 })

  doc.pipe(stream)

  // Header
  doc.fontSize(20).text('Laudo de Avaliação Veicular - snapAuto', { align: 'center' })
  doc.moveDown(2)

  // Basic Info
  doc.fontSize(12).font('Helvetica-Bold').text('ID da Avaliação:')
  doc.font('Helvetica').text(evaluation.id)
  doc.moveDown(0.5)
  doc.font('Helvetica-Bold').text('Data da Avaliação:')
  doc.font('Helvetica').text(new Date(evaluation.completedAt).toLocaleString('pt-BR'))
  doc.moveDown(2)

  // Result Summary
  const { result } = evaluation
  doc.fontSize(16).font('Helvetica-Bold').text('Resumo da Avaliação', { underline: true })
  doc.moveDown()

  const summaryY = doc.y;
  doc.fontSize(12).font('Helvetica-Bold').text('Status Legal: ')
  doc.font('Helvetica').text(result.legal_status?.toUpperCase() || 'N/A', { continued: true })
  doc.moveUp()
  doc.x = 250;
  doc.font('Helvetica-Bold').text('Pontuação Geral: ')
  doc.font('Helvetica').text(`${result.overall_score || 'N/A'} / 100`)
  doc.x = 50;
  doc.y = summaryY + 15;
  doc.font('Helvetica-Bold').text('Estado de Conservação: ')
  doc.font('Helvetica').text(result.conservation_status || 'N/A')
  doc.moveDown(2)


  // Scores
  doc.fontSize(14).font('Helvetica-Bold').text('Pontuações por Categoria:', { underline: true })
  doc.moveDown(0.5)
  const scores = [
    { label: 'Carroceria', score: result.bodywork_score },
    { label: 'Pintura', score: result.paint_score },
    { label: 'Vidros e Faróis', score: result.glass_lights_score },
    { label: 'Pneus e Rodas', score: result.tires_wheels_score },
    { label: 'Interior', score: result.interior_score },
  ]
  scores.forEach(({ label, score }) => {
    if (score !== undefined && score !== null) {
      doc.fontSize(11).font('Helvetica').text(`- ${label}:`).font('Helvetica-Bold').text(`${score} / 100`, { align: 'right' })
    }
  })
  doc.moveDown(2)

  // Damages
  if (result.damages_detected?.length > 0) {
    doc.fontSize(14).font('Helvetica-Bold').text('Danos Detectados:', { underline: true })
    doc.moveDown(0.5)
    doc.fontSize(11).font('Helvetica').list(result.damages_detected, { bulletRadius: 1.5, textIndent: 10, bulletIndent: 10 })
    doc.moveDown(2)
  }

  // Recommendations
  if (result.recommendations?.length > 0) {
    doc.fontSize(14).font('Helvetica-Bold').text('Recomendações:', { underline: true })
    doc.moveDown(0.5)
    doc.fontSize(11).font('Helvetica').list(result.recommendations, { bulletRadius: 1.5, textIndent: 10, bulletIndent: 10 })
    doc.moveDown(2)
  }
  
  // Best Frames
  if (result.best_frames?.length > 0) {
    doc.fontSize(14).font('Helvetica-Bold').text('Frames Relevantes:', { underline: true })
    doc.moveDown(0.5)
    result.best_frames.forEach(frame => {
        doc.fontSize(11).font('Helvetica').text(`• ${frame.filename || 'Frame'}: `, { continued: true }).font('Helvetica-Oblique').text(frame.reason)
    })
    doc.moveDown(2)
  }

  // Footer
  doc.y = 750
  doc.fontSize(8).font('Helvetica').text('Laudo gerado por snapAuto', { align: 'center'})


  doc.end()
}
