/* ==========================================================================
   SNACKEANDO — MOTOR DE CONTRATO MAESTRO RENTA CERO ($0 MXN) BLINDADO
   Precarga automáticamente la información de EL OPERADOR (Mercadotecnia en Punto)
   y de EL TITULAR (Cliente + Bóveda KYC) para generar PDF solo en Fase 4 con Vo.Bo.
   ========================================================================== */

(function () {
    'use strict';

    // ------------------------------------------------------------------
    // 1. DATOS FIJOS DE EL OPERADOR (MERCADOTECNIA EN PUNTO / SNACKEANDO)
    //    Actualizar en cuanto Finanzas entregue Acta, Poder y CSF vigentes.
    // ------------------------------------------------------------------
    const OPERATOR_LEGAL_CONFIG = {
        razonSocial: 'MERCADOTECNIA EN PUNTO, S.A. DE C.V.',
        marcaComercial: 'SNACKEANDO',
        repLegal: '[POR COMPLETAR — REPRESENTANTE LEGAL OPERADOR]',
        cargoRep: '[Administrador Único / Apoderado Legal]',
        actaNumero: '[POR COMPLETAR — ESCRITURA CONSTITUTIVA]',
        actaFecha: '[POR COMPLETAR]',
        notarioNum: '[POR COMPLETAR]',
        notarioCiudad: '[POR COMPLETAR]',
        folioMercantil: '[POR COMPLETAR — FOLIO MERCANTIL]',
        poderNumero: '[POR COMPLETAR — PODER NOTARIAL]',
        poderFecha: '[POR COMPLETAR]',
        poderNotario: '[POR COMPLETAR]',
        rfc: '[POR COMPLETAR — RFC MERCADOTECNIA EN PUNTO]',
        domicilio: '[POR COMPLETAR — DOMICILIO FISCAL OPERADOR]',
        telefono: '56 6693 9090',
        correo: 'ventas@snackeando.org',
        vigenciaMeses: 12,
        valorReposicionMaquina: '$145,000.00 MXN',
        penaRetiroAnticipado: '$8,500.00 MXN',
        penaEvento: '$25,000.00 MXN',
        penaDiaObstruccion: '$1,500.00 MXN',
        jurisdiccion: 'Toluca / Lerma, Estado de México',
        ciudadFirma: 'Lerma, Estado de México'
    };

    const REQUIRED_TITULAR_FIELDS = [
        { key: 'legal_name', label: 'Razón Social del Cliente' },
        { key: 'rfc', label: 'RFC del Cliente (12 o 13 caracteres)' },
        { key: 'fiscal_regime', label: 'Régimen Fiscal' },
        { key: 'legal_rep_name', label: 'Nombre del Representante Legal que firma' },
        { key: 'legal_rep_role', label: 'Cargo / Carácter del Representante (Apoderado / Adm. Único)' },
        { key: 'address', label: 'Domicilio completo del Inmueble (Planta)' },
        { key: 'spot_area', label: 'Área / Punto de instalación en planta' }
    ];

    const OPTIONAL_NOTARIAL_FIELDS = [
        { key: 'legal_acta_num', label: 'No. Escritura Constitutiva' },
        { key: 'legal_acta_date', label: 'Fecha Acta Constitutiva' },
        { key: 'legal_notary_num', label: 'No. Notario Público' },
        { key: 'legal_notary_city', label: 'Ciudad Notaría' },
        { key: 'legal_poder_num', label: 'No. Escritura Poder (si aplica)' }
    ];

    const REQUIRED_KYC_DOCS = [
        { key: 'csf', flag: 'kyc_csf', label: 'Constancia de Situación Fiscal (CSF)' },
        { key: 'acta_poder', flag: 'kyc_acta', label: 'Acta Constitutiva y Poder' },
        { key: 'ine', flag: 'kyc_ine', label: 'INE Representante Legal' },
        { key: 'domicilio', flag: 'kyc_domicilio', label: 'Comprobante de Domicilio Planta' }
    ];

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function formatSpanishLongDate(dateObj) {
        const d = dateObj || new Date();
        const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
        return `${d.getDate()} de ${months[d.getMonth()]} de ${d.getFullYear()}`;
    }

    function getMissingOperatorFields() {
        const checkKeys = [
            ['repLegal', 'Representante Legal Operador'],
            ['rfc', 'RFC Operador'],
            ['domicilio', 'Domicilio Fiscal Operador'],
            ['actaNumero', 'Escritura Constitutiva Operador'],
            ['folioMercantil', 'Folio Mercantil Operador']
        ];
        return checkKeys
            .filter(([k]) => String(OPERATOR_LEGAL_CONFIG[k] || '').includes('[POR COMPLETAR'))
            .map(([, label]) => label);
    }

    function validateClientContractReadiness(c) {
        const missingFields = [];
        for (const f of REQUIRED_TITULAR_FIELDS) {
            const v = String((c && c[f.key]) || '').trim();
            if (!v) missingFields.push(f.label);
        }
        const planned = Math.max(0, parseInt((c && c.planned_machines) || 0, 10) || 0);
        if (planned < 1) {
            missingFields.push('Cantidad de máquinas acordadas (>= 1)');
        }

        const missingOptionalNotarial = OPTIONAL_NOTARIAL_FIELDS
            .filter(f => !String((c && c[f.key]) || '').trim())
            .map(f => f.label);

        const docsObj = (c && c.vault_docs) || {};
        const missingDocs = REQUIRED_KYC_DOCS
            .filter(d => !docsObj[d.key] && !(c && c[d.flag]))
            .map(d => d.label);

        return {
            missingFields,
            missingDocs,
            missingOptionalNotarial,
            missingOperatorFields: getMissingOperatorFields(),
            isFieldsComplete: missingFields.length === 0,
            isDocsComplete: missingDocs.length === 0
        };
    }

    function buildKycRequestWhatsAppText(c) {
        const contact = (c && c.contact_name) ? c.contact_name.trim() : 'equipo';
        const company = (c && c.company_name) ? c.company_name.trim() : 'su empresa';
        const machCount = Math.max(1, parseInt((c && c.planned_machines) || 1, 10) || 1);
        return [
            `Hola ${contact}, qué gusto saludarte de *Snackeando* 👋.`,
            ``,
            `Para elaborar el *Contrato de Uso de Espacio y Suministro Renta Cero ($0 MXN)* para *${company}* (${machCount} máquina(s) con subsidio de precios por publicidad digital), ¿nos ayudas compartiendo los siguientes documentos legales/fiscales?`,
            ``,
            `1️⃣ *Constancia de Situación Fiscal (CSF)* actualizada`,
            `2️⃣ *Acta Constitutiva* (carátula e inscripción)`,
            `3️⃣ *Poder Notarial* del Representante Legal que firmará (si no viene en el acta)`,
            `4️⃣ *INE o Pasaporte* vigente del Representante Legal`,
            `5️⃣ *Comprobante de domicilio* de la planta / punto de instalación (recibo CFE/agua o carátula de contrato)`,
            ``,
            `En cuanto nos los envíes por este medio o a *ventas@snackeando.org*, generamos el documento definitivo para su revisión y firma. ¡Muchas gracias!`
        ].join('\n');
    }

    function openArmoredContractPrintView(c, linkedAssets) {
        if (!c) return;
        const readiness = validateClientContractReadiness(c);
        const op = OPERATOR_LEGAL_CONFIG;
        const assets = Array.isArray(linkedAssets) ? linkedAssets : [];
        const planned = Math.max(1, parseInt(c.planned_machines, 10) || assets.length || 1);
        const contractDate = formatSpanishLongDate(new Date());

        const fieldVal = (val, fallback) => {
            const s = String(val || '').trim();
            return s ? esc(s) : `<span class="pend">${esc(fallback)}</span>`;
        };
        const opVal = (val) => {
            const s = String(val || '').trim();
            return s.includes('[POR COMPLETAR') ? `<span class="pend">${esc(s)}</span>` : esc(s);
        };

        const assetRowsHtml = (() => {
            const rows = [];
            for (let i = 0; i < Math.max(planned, assets.length); i++) {
                const a = assets[i] || null;
                rows.push(`
                    <tr>
                        <td><strong>${a ? esc(a.id) : `MAQ-${i + 1} (Por asignar)`}</strong></td>
                        <td>${a ? esc(a.model || 'AMS LTC39') : 'AMS LTC39 / Equivalente'}</td>
                        <td>${a ? esc(a.serial_number || 'Por confirmar') : 'Por confirmar en entrega'}</td>
                        <td>${esc(c.spot_area || 'Área asignada en planta')}</td>
                        <td>110V · Verificada</td>
                        <td>${esc(op.valorReposicionMaquina)}</td>
                    </tr>
                `);
            }
            return rows.join('');
        })();

        const firstAsset = assets[0] || {};
        const opWarnings = readiness.missingOperatorFields.length
            ? `Faltan datos fijos de EL OPERADOR (${readiness.missingOperatorFields.join(', ')}) en contract-engine.js.`
            : '';
        const notarialNote = readiness.missingOptionalNotarial.length
            ? `Campos notariales de EL TITULAR por completar si aplica Persona Moral: ${readiness.missingOptionalNotarial.join(', ')}.`
            : '';

        const htmlDoc = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Contrato Renta Cero Snackeando — ${esc(c.company_name || c.legal_name)}</title>
<style>
  @page { size: letter; margin: 16mm 18mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Calibri', 'Segoe UI', Arial, sans-serif;
    color: #1e293b;
    background: #e2e8f0;
    margin: 0;
    padding: 20px 0 40px;
    font-size: 10.5pt;
    line-height: 1.45;
  }
  .toolbar {
    max-width: 820px;
    margin: 0 auto 14px;
    background: #0f172a;
    color: #fff;
    padding: 12px 18px;
    border-radius: 10px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .toolbar-btn {
    background: #10b981;
    color: #fff;
    border: none;
    padding: 8px 16px;
    border-radius: 7px;
    font-weight: 700;
    cursor: pointer;
    font-size: 13px;
  }
  .toolbar-btn.sec { background: #334155; }
  .notice-bar {
    max-width: 820px;
    margin: 0 auto 12px;
    background: #fef3c7;
    border: 1px solid #f59e0b;
    color: #92400e;
    padding: 9px 14px;
    border-radius: 8px;
    font-size: 12px;
  }
  .sheet {
    max-width: 820px;
    margin: 0 auto 24px;
    background: #fff;
    padding: 26mm 22mm;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
    border-radius: 4px;
  }
  .hdr-meta { text-align: right; font-size: 8.5pt; color: #64748b; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 0.05em; }
  h1 { text-align: center; font-size: 13pt; color: #0f172a; margin: 0 0 4px; text-transform: uppercase; }
  .sub { text-align: center; font-size: 9.5pt; color: #475569; font-style: italic; margin: 0 0 16px; }
  h2 { font-size: 11pt; color: #0f172a; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 3px; margin: 16px 0 8px; letter-spacing: 0.06em; }
  p { text-align: justify; margin: 0 0 8px; }
  ul { margin: 4px 0 10px 18px; padding: 0; }
  li { text-align: justify; margin-bottom: 4px; }
  .clause-title { font-weight: 700; color: #0f172a; }
  .pend { background: #fef3c7; color: #b45309; font-weight: 700; padding: 0 3px; border-radius: 3px; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 9.2pt; }
  th { background: #0f172a; color: #fff; text-align: left; padding: 6px 8px; border: 1px solid #0f172a; }
  td { padding: 6px 8px; border: 1px solid #cbd5e1; vertical-align: top; }
  .sig-grid { width: 100%; border-collapse: collapse; margin-top: 22px; page-break-inside: avoid; }
  .sig-grid td { border: none; text-align: center; width: 50%; padding: 14px 16px 6px; }
  .sig-line { border-top: 1px solid #0f172a; margin: 36px 20px 6px; }
  .page-break { page-break-before: always; margin-top: 24px; padding-top: 14px; border-top: 2px dashed #cbd5e1; }
  @media print {
    body { background: #fff; padding: 0; }
    .toolbar, .notice-bar { display: none !important; }
    .sheet { box-shadow: none; padding: 0; margin: 0; max-width: none; }
    .page-break { border-top: none; margin-top: 0; padding-top: 0; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div>
      <strong>Contrato Renta Cero ($0 MXN) · ${esc(c.company_name || c.legal_name)}</strong>
      <div style="font-size:11.5px; color:#cbd5e1;">Generado desde Snackeando B2B · Formato Carta listo para PDF o firma</div>
    </div>
    <div style="display:flex; gap:8px;">
      <button class="toolbar-btn" onclick="window.print()">Descargar / Guardar como PDF</button>
      <button class="toolbar-btn sec" onclick="window.close()">Cerrar</button>
    </div>
  </div>
  ${(opWarnings || notarialNote) ? `<div class="notice-bar"><strong>Aviso de revisión previa:</strong> ${esc([opWarnings, notarialNote].filter(Boolean).join(' · '))}</div>` : ''}

  <div class="sheet">
    <div class="hdr-meta">${esc(op.marcaComercial)} · CONTRATO MAESTRO DE USO DE ESPACIO Y SUMINISTRO (RENTA CERO)</div>
    <h1>CONTRATO MERCANTIL DE AUTORIZACIÓN DE USO DE ESPACIO, SUMINISTRO Y OPERACIÓN DE MÁQUINAS EXPENDEDORAS BAJO ESQUEMA RENTA CERO ($0.00 MXN)</h1>
    <p class="sub">Documento Jurídico Blindado · Beneficio Subsidiado por Publicidad Digital en Pantalla Superior</p>

    <p>
      CONTRATO MERCANTIL DE AUTORIZACIÓN DE USO DE ESPACIO, SUMINISTRO Y OPERACIÓN DE MÁQUINAS EXPENDEDORAS QUE CELEBRAN, POR UNA PARTE,
      <strong>${opVal(op.razonSocial)}</strong> (OPERADORA DE LA MARCA COMERCIAL <strong>“${esc(op.marcaComercial)}”</strong>), REPRESENTADA EN ESTE ACTO POR
      <strong>${opVal(op.repLegal)}</strong>, EN SU CARÁCTER DE <strong>${opVal(op.cargoRep)}</strong>, A QUIEN EN LO SUCESIVO SE LE DENOMINARÁ
      <strong>“EL OPERADOR”</strong>; Y POR LA OTRA PARTE, <strong>${fieldVal(c.legal_name || c.company_name, '[RAZÓN SOCIAL CLIENTE]')}</strong>
      (NOMBRE COMERCIAL: <strong>${esc(c.company_name || c.legal_name)}</strong>), REPRESENTADA EN ESTE ACTO POR
      <strong>${fieldVal(c.legal_rep_name, '[REPRESENTANTE LEGAL CLIENTE]')}</strong>, EN SU CARÁCTER DE
      <strong>${fieldVal(c.legal_rep_role, '[CARGO REPRESENTANTE]')}</strong>, A QUIEN EN LO SUCESIVO SE LE DENOMINARÁ <strong>“EL TITULAR”</strong>;
      Y CONJUNTAMENTE <strong>“LAS PARTES”</strong>, AL TENOR DE LAS SIGUIENTES DECLARACIONES Y CLÁUSULAS:
    </p>

    <h2>D E C L A R A C I O N E S</h2>
    <p><strong>I. Declara EL OPERADOR, por conducto de su representante legal, que:</strong></p>
    <ul>
      <li>Es una sociedad mercantil constituida conforme a las leyes de los Estados Unidos Mexicanos, según consta en la escritura pública número ${opVal(op.actaNumero)}, de fecha ${opVal(op.actaFecha)}, otorgada ante la fe del Notario Público número ${opVal(op.notarioNum)} de ${opVal(op.notarioCiudad)}, e inscrita en el Registro Público de Comercio bajo el folio mercantil ${opVal(op.folioMercantil)}.</li>
      <li>Su representante legal cuenta con facultades suficientes para obligarla en los términos de este contrato, según consta en la escritura pública número ${opVal(op.poderNumero)}, de fecha ${opVal(op.poderFecha)}, ante el Notario Público número ${opVal(op.poderNotario)}, facultades que no le han sido revocadas ni limitadas.</li>
      <li>Su Registro Federal de Contribuyentes (RFC) es <strong>${opVal(op.rfc)}</strong> y dentro de su objeto social se encuentra la adquisición, instalación, operación, abastecimiento y mantenimiento de máquinas expendedoras inteligentes, así como la explotación de pauta publicitaria digital en ellas.</li>
      <li>Es legítima propietaria (o legítima poseedora autorizada) de las máquinas expendedoras inteligentes, pantallas digitales superiores, sistemas de cobro, telemetría, mercancía y efectivo que introduce e instala en el inmueble de EL TITULAR.</li>
      <li>Señala como domicilio para notificaciones el ubicado en ${opVal(op.domicilio)}, teléfono ${esc(op.telefono)} y correo electrónico oficial <strong>${esc(op.correo)}</strong>.</li>
    </ul>

    <p><strong>II. Declara EL TITULAR, por conducto de su representante legal, que:</strong></p>
    <ul>
      <li>Es una persona moral constituida conforme a las leyes mexicanas según consta en la escritura pública número ${fieldVal(c.legal_acta_num, '[ESCRITURA CONSTITUTIVA CLIENTE]')}, de fecha ${fieldVal(c.legal_acta_date, '[FECHA ACTA]')}, otorgada ante la fe del Notario Público número ${fieldVal(c.legal_notary_num, '[NO. NOTARIO]')} de ${fieldVal(c.legal_notary_city, '[CIUDAD NOTARÍA]')}, y su representante cuenta con facultades suficientes según escritura pública número ${fieldVal(c.legal_poder_num || c.legal_acta_num, '[ESCRITURA PODER]')}, manifestando bajo protesta de decir verdad que no le han sido revocadas ni limitadas.</li>
      <li>Su Registro Federal de Contribuyentes (RFC) es <strong>${fieldVal(c.rfc, '[RFC CLIENTE]')}</strong> y su régimen fiscal vigente es ${fieldVal(c.fiscal_regime, '[RÉGIMEN FISCAL]')}.</li>
      <li>Tiene la posesión legítima y pacífica del inmueble ubicado en <strong>${fieldVal(c.address, '[DOMICILIO COMPLETO PLANTA]')}</strong> (en adelante, <strong>“EL INMUEBLE”</strong>), en su carácter de ${fieldVal(c.legal_possession, 'Propietario / Arrendatario autorizado')}, donde opera el centro de trabajo denominado <strong>${esc(c.company_name)}</strong> (${c.headcount || 0} colaboradores aprox.), acreditándolo con ${fieldVal(c.legal_doc_possession, 'Comprobante de domicilio / Título de posesión en Bóveda KYC')}.</li>
      <li>En caso de ser arrendatario o poseedor derivado de EL INMUEBLE, cuenta con facultades contractuales o consentimiento suficiente para autorizar la colocación de máquinas expendedoras dentro de sus instalaciones sin infringir reglamento alguno.</li>
      <li>Reconoce expresamente que las máquinas expendedoras, pantallas publicitarias, refacciones, sistemas de cobro, mercancía y efectivo son propiedad exclusiva de EL OPERADOR y no forman parte ni formarán parte del activo o patrimonio de EL TITULAR.</li>
      <li>EL INMUEBLE cuenta con espacio cubierto bajo techo de <strong>${fieldVal(c.surface_m2 || '1.5', '1.5')} m²</strong> en el área de <strong>${fieldVal(c.spot_area, '[ÁREA / PUNTO DE INSTALACIÓN]')}</strong>, con toma eléctrica dedicada de <strong>110V</strong> y tierra física en condiciones seguras, libre de embargos o clausuras.</li>
      <li>Señala como domicilio para notificaciones el ubicado en ${fieldVal(c.address, '[DOMICILIO]')}, teléfono ${fieldVal(c.contact_phone, '[TELÉFONO]')} y correo electrónico <strong>${fieldVal(c.contact_email, '[CORREO CONTACTO]')}</strong>, designando como enlace operativo a ${fieldVal(c.contact_name, '[CONTACTO EN SITIO]')} (${fieldVal(c.contact_role, 'RH / Operaciones')}).</li>
    </ul>

    <p><strong>III. Declaran LAS PARTES que</strong> se reconocen mutuamente la personalidad con que comparecen y acuerdan sujetarse a las siguientes:</p>

    <h2>C L Á U S U L A S</h2>
    <p><span class="clause-title">PRIMERA. Objeto y Modelo Renta Cero ($0.00 MXN).</span> EL TITULAR autoriza a EL OPERADOR a colocar, instalar, operar, abastecer, mantener y, en su momento, retirar <strong>${planned}</strong> máquina(s) expendedora(s) inteligente(s) y sus accesorios descritos en el <strong>Anexo A</strong> (en adelante, <strong>“LAS MÁQUINAS”</strong>) dentro de EL INMUEBLE (<strong>“EL ESPACIO”</strong>), bajo el esquema integral denominado <strong>“Renta Cero”</strong>. En consecuencia, EL OPERADOR no cobrará renta fija, cuota de instalación, fianza ni penalización por consumos mínimos a EL TITULAR, y EL TITULAR tampoco cobrará renta, comisión, participación ni contraprestación dineraria alguna a EL OPERADOR.</p>

    <p><span class="clause-title">SEGUNDA. Beneficio Económico y Explotación Publicitaria.</span> LAS PARTES convienen que el beneficio económico para EL TITULAR consiste en que EL OPERADOR subsidiará los precios de venta al público de snacks y bebidas en beneficio directo de los colaboradores de EL TITULAR, financiando el equipo, operación y subsidio mediante el derecho exclusivo de EL OPERADOR para comercializar, proyectar y explotar pauta publicitaria digital de terceros y promociones en la pantalla superior de LAS MÁQUINAS. Adicionalmente, sin costo, EL OPERADOR podrá proyectar hasta 1 (un) comunicado interno mensual de Recursos Humanos de EL TITULAR sujeto a lineamientos de formato.</p>

    <p><span class="clause-title">TERCERA. Naturaleza Jurídica.</span> Este contrato es estrictamente mercantil y atípico, regulado por el Código de Comercio y supletoriamente por el Código Civil aplicable. No constituye arrendamiento oneroso de EL INMUEBLE, comodato sobre LAS MÁQUINAS, depósito, consignación, sociedad ni relación laboral o de subordinación entre el personal de LAS PARTES.</p>

    <p><span class="clause-title">CUARTA. El Espacio y Suministro Eléctrico 110V.</span> EL TITULAR asigna EL ESPACIO bajo techo en <strong>${fieldVal(c.spot_area, '[ÁREA]')}</strong> (${fieldVal(c.surface_m2 || '1.5', '1.5')} m²), manteniéndolo libre, visible y accesible durante el horario operativo (${fieldVal(c.shifts || 'Turnos operativos de planta', 'Horario laboral')}). EL TITULAR proveerá de manera continua, las 24 horas del día, los 365 días del año y <strong>sin costo para EL OPERADOR</strong>, suministro eléctrico estable mediante toma dedicada de <strong>110V</strong> con tierra física. Queda prohibido a EL TITULAR desconectar, apagar, reubicar u obstruir LAS MÁQUINAS sin autorización escrita de EL OPERADOR.</p>

    <p><span class="clause-title">QUINTA. Propiedad Exclusiva de LOS BIENES y Renuncia Expresa a Retención.</span> LAS MÁQUINAS, pantallas digitales, sistemas de cobro, telemetría, anclajes, mercancía, fondos electrónicos y efectivo (<strong>“LOS BIENES”</strong>) son propiedad exclusiva e inalienable de EL OPERADOR. No generan presunción de propiedad ni constituyen mejoras de EL INMUEBLE. <strong>EL TITULAR renuncia expresa e irrevocablemente a cualquier derecho de retención, privilegio, prenda o medida precautoria</strong> sobre LOS BIENES por cualquier causa o controversia.</p>

    <p><span class="clause-title">SEXTA. Blindaje frente a Terceros, Embargos y Concursos.</span> EL TITULAR se obliga a: (a) conservar visible la placa e identificador QR de propiedad de EL OPERADOR; (b) exhibir copia de este contrato y de la <strong>Constancia de Propiedad (Anexo B)</strong> ante propietarios, administraciones o actuarios en caso de embargo, secuestro, clausura o desalojo, haciendo constar en acta que LOS BIENES pertenecen a un tercero; (c) notificar a EL OPERADOR dentro de las <strong>24 horas</strong> siguientes enviando copia del acta; y (d) cubrir gastos y honorarios de tercerías excluyentes de dominio cuando el aseguramiento derive de obligaciones de EL TITULAR.</p>

    <p><span class="clause-title">SÉPTIMA. Llaves, Códigos, Telemetría y Efectivo.</span> Las llaves, contraseñas, credenciales de telemetría y accesos a sistemas de cobro son exclusivos de EL OPERADOR. Queda prohibido a EL TITULAR o su personal abrir, forzar, reprogramar o extraer mercancía o efectivo. Toda incidencia al usuario se atiende directamente mediante el QR de soporte de EL OPERADOR.</p>

    <p><span class="clause-title">OCTAVA. Libre Acceso y Derecho Incondicional de Retiro.</span> EL TITULAR garantiza acceso libre al personal y transportistas acreditados de EL OPERADOR dentro de la ventana operativa <strong>${fieldVal(c.restock_window || 'Lunes a Viernes horario laboral', 'Por confirmar ventana')}</strong> (o fuera de horario previo aviso de 24 horas). EL OPERADOR podrá retirar LOS BIENES en cualquier momento sin requerir orden judicial ni condicionamiento alguno. La obstrucción al acceso o retiro por más de <strong>48 horas</strong> generará la pena diaria prevista en la Cláusula Décima Octava y las acciones legales aplicables.</p>

    <p><span class="clause-title">NOVENA. Operación, Abastecimiento y Calidad por EL OPERADOR.</span> EL OPERADOR aporta al 100% los equipos, instalación, logística de resurtido por telemetría, recaudación y mantenimiento preventivo y correctivo, siendo único responsable de la calidad, caducidad, etiquetado e inocuidad de los productos expedidos y determinando libremente el surtido y precios subsidiados.</p>

    <p><span class="clause-title">DÉCIMA. Exclusividad.</span> Durante la vigencia de este contrato y por <strong>6 (seis) meses</strong> posteriores ante terminación imputable a EL TITULAR, éste no instalará ni permitirá en el mismo inmueble máquinas expendedoras competidoras de snacks, bebidas frías o micro-mercados automatizados.</p>

    <p><span class="clause-title">DÉCIMA PRIMERA. Cuidado de LOS BIENES y Responsabilidad por Daños o Mal Uso.</span> EL TITULAR responderá íntegramente frente a EL OPERADOR por pérdida, robo, vandalismo, destrucción, daño físico o desperfecto técnico de LAS MÁQUINAS ocasionado por: (1) dolo, culpa, negligencia, golpes, derrames intencionales o <strong>mal uso ocasionado por colaboradores, empleados, contratistas o visitantes dentro de EL INMUEBLE</strong>; (2) reubicación, desconexión o manipulación no autorizada; (3) fallas de vigilancia o cierre inadecuado; o (4) fallas eléctricas, sobrecargas, ausencia de tierra física, variaciones severas de voltaje o filtraciones de EL INMUEBLE. En estos casos cubrirá la reparación integral o el <strong>Valor de Reposición (${esc(op.valorReposicionMaquina)})</strong> por unidad más mercancía y efectivo faltantes dentro de los <strong>10 días hábiles</strong> siguientes. EL OPERADOR solo absorbe el desgaste natural ordinario y defectos internos de fábrica.</p>

    <p><span class="clause-title">DÉCIMA SEGUNDA. Siniestros, Robos o Daños.</span> Ante cualquier siniestro, vandalismo o daño por mal uso, EL TITULAR avisará a EL OPERADOR en máximo <strong>12 horas</strong>, no moverá las máquinas, entregará grabaciones íntegras de CCTV del día del evento y día anterior, y colaborará en actas, denuncias o trámites de seguro.</p>

    <p><span class="clause-title">DÉCIMA TERCERA. Seguros.</span> EL OPERADOR podrá asegurar LOS BIENES a su discreción, sin que ello libere a EL TITULAR de su responsabilidad directa conforme a la Cláusula Décima Primera ni impida la subrogación legal.</p>

    <p><span class="clause-title">DÉCIMA CUARTA. Límite de Responsabilidad de EL OPERADOR.</span> EL OPERADOR responderá únicamente por daños directos materiales causados por su propio personal durante maniobras, reclamados por escrito dentro de 5 días hábiles, sin responsabilidad por lucro cesante ni caso fortuito o cortes eléctricos externos.</p>

    <p><span class="clause-title">DÉCIMA QUINTA. Vigencia.</span> Vigencia mínima forzosa para EL TITULAR y voluntaria para EL OPERADOR de <strong>${esc(c.contract_term_months || op.vigenciaMeses)} meses</strong> contados desde la instalación documentada en el Anexo A, renovable automáticamente por periodos de 12 meses salvo aviso escrito con <strong>30 días naturales</strong> de anticipación.</p>

    <p><span class="clause-title">DÉCIMA SEXTA. Terminación Anticipada.</span> EL OPERADOR podrá terminar en cualquier momento con aviso de <strong>15 días naturales</strong> o de inmediato por baja rentabilidad o riesgo físico/jurídico. EL TITULAR solo podrá cancelar sin causa después de 6 meses con preaviso de <strong>60 días naturales</strong>; de hacerlo antes, cubrirá <strong>${esc(op.penaRetiroAnticipado)}</strong> por máquina como costo logístico de instalación y retiro.</p>

    <p><span class="clause-title">DÉCIMA SÉPTIMA. Rescisión.</span> EL OPERADOR podrá rescindir de pleno derecho si EL TITULAR abre, desconecta o daña LAS MÁQUINAS, impide el acceso o retiro, omite protegerlas frente a embargos, viola exclusividad, cierra o es clausurado >15 días o incumple cualquier otra obligación tras requerimiento de 5 días hábiles.</p>

    <p><span class="clause-title">DÉCIMA OCTAVA. Pena Convencional.</span> El incumplimiento a las causales graves de la cláusula anterior causará pena convencional de <strong>${esc(op.penaEvento)}</strong> por evento más <strong>${esc(op.penaDiaObstruccion)}</strong> por cada día natural de obstrucción al retiro después de 48 horas, adicional al pago de daños o reposición y hasta el valor total de los equipos instalados.</p>

    <p><span class="clause-title">DÉCIMA NOVENA. Efectos de Terminación.</span> EL OPERADOR dispondrá de <strong>10 días hábiles</strong> para retirar LOS BIENES levantando el Acta de Retiro (Anexo C), manteniendo EL TITULAR sus obligaciones de resguardo y acceso hasta la salida física.</p>

    <p><span class="clause-title">VIGÉSIMA. Venta o Cambio de Ocupante.</span> EL TITULAR avisará con <strong>30 días naturales</strong> previos a cualquier venta, traspaso o desocupación, garantizando la salida segura de LOS BIENES o subrogación escrita del nuevo ocupante.</p>

    <p><span class="clause-title">VIGÉSIMA PRIMERA. Cesión.</span> EL OPERADOR podrá ceder sus derechos a afiliadas o adquirentes mediante simple aviso; EL TITULAR requerirá autorización escrita previa.</p>

    <p><span class="clause-title">VIGÉSIMA SEGUNDA. Independencia Laboral y Fiscal.</span> Cada parte responde de su propio personal ante IMSS, INFONAVIT y autoridades laborales o fiscales.</p>

    <p><span class="clause-title">VIGÉSIMA TERCERA. Confidencialidad y Datos.</span> EL TITULAR guardará confidencialidad sobre telemetría, ventas y esquemas publicitarios; los datos personales se tratarán conforme a la ley mexicana vigente.</p>

    <p><span class="clause-title">VIGÉSIMA CUARTA. Fecha Cierta, Firma Electrónica, Integridad y Jurisdicción.</span> Cualquiera de LAS PARTES podrá solicitar ratificación ante fedatario público. LAS PARTES reconocen plena validez a firma autógrafa o electrónica. Este instrumento y sus Anexos A, B y C integran el acuerdo total y se someten a las leyes y tribunales competentes de <strong>${esc(op.jurisdiccion)}</strong>.</p>

    <p style="margin-top:12px;">Leído que fue el presente contrato, lo firman por duplicado en <strong>${esc(c.municipality || op.ciudadFirma)}</strong>, el <strong>${esc(contractDate)}</strong>.</p>

    <table class="sig-grid">
      <tr><td><strong>EL OPERADOR</strong></td><td><strong>EL TITULAR</strong></td></tr>
      <tr>
        <td><div class="sig-line"></div><strong>${opVal(op.razonSocial)}</strong><br>Por: ${opVal(op.repLegal)}<br>${opVal(op.cargoRep)}</td>
        <td><div class="sig-line"></div><strong>${fieldVal(c.legal_name || c.company_name, '[RAZÓN SOCIAL CLIENTE]')}</strong><br>Por: ${fieldVal(c.legal_rep_name, '[REPRESENTANTE LEGAL]')}<br>${fieldVal(c.legal_rep_role, '[CARGO]')}</td>
      </tr>
      <tr>
        <td><div class="sig-line"></div>TESTIGO 1 · Nombre y Firma</td>
        <td><div class="sig-line"></div>TESTIGO 2 · Nombre y Firma</td>
      </tr>
    </table>

    <div class="page-break">
      <h2>ANEXO A · ACTA DE ENTREGA-RECEPCIÓN, INVENTARIO Y CROQUIS</h2>
      <p>Vinculado al Contrato de fecha <strong>${esc(contractDate)}</strong> entre <strong>${opVal(op.razonSocial)}</strong> y <strong>${fieldVal(c.legal_name || c.company_name, '[CLIENTE]')}</strong>.</p>
      <table>
        <thead>
          <tr><th>ID Activo</th><th>Modelo</th><th>No. de Serie</th><th>Área en Planta</th><th>Toma 110V</th><th>Valor Reposición</th></tr>
        </thead>
        <tbody>${assetRowsHtml}</tbody>
      </table>
      <p style="font-size:9.2pt;"><strong>Verificación en entrega:</strong> Espacio bajo techo ${fieldVal(c.surface_m2 || '1.5', '1.5')} m² · Ventana abasto: ${fieldVal(c.restock_window || 'Horario laboral', 'Por definir')} · Soporte QR activo · Recibe por EL TITULAR: __________________________ Fecha: ____ / ____ / ______</p>

      <h2>ANEXO B · CONSTANCIA DE PROPIEDAD EXCLUSIVA DE LOS BIENES</h2>
      <p>A QUIEN CORRESPONDA (ARRENDADORES, ADMINISTRACIÓN DE PARQUE INDUSTRIAL, ACTUARIOS Y AUTORIDADES): Se hace constar que las máquinas expendedoras inteligentes descritas en el Anexo A (ej. ID: ${esc(firstAsset.id || 'Por asignar')}, Serie: ${esc(firstAsset.serial_number || 'Por asignar')}) identificadas con placa de <strong>${esc(op.marcaComercial)}</strong>, ubicadas en <strong>${fieldVal(c.address, '[DOMICILIO PLANTA]')}</strong> ocupado por <strong>${fieldVal(c.legal_name || c.company_name, '[CLIENTE]')}</strong>, así como su pantalla digital, mercancía y efectivo, son propiedad exclusiva de <strong>${opVal(op.razonSocial)}</strong> (RFC: <strong>${opVal(op.rfc)}</strong>) bajo Contrato Renta Cero vigente, no formando parte del activo ni garantía embargable del ocupante.</p>

      <h2>ANEXO C · ACTA DE RETIRO DE EQUIPO Y FINIQUITO</h2>
      <table>
        <thead>
          <tr><th>ID / Serie Retirada</th><th>Estado Físico del Equipo</th><th>Estado del Espacio</th><th>Adeudo Daños / Reposición</th><th>Fecha Retiro</th></tr>
        </thead>
        <tbody>
          <tr><td>${esc(firstAsset.id || 'Por asignar')} / ${esc(firstAsset.serial_number || 'Por asignar')}</td><td>[ ] Íntegro  [ ] Con daño</td><td>[ ] Sin novedad</td><td>$ 0.00 / Por liquidar: ______</td><td>____ / ____ / ______</td></tr>
        </tbody>
      </table>
      <p style="font-size:9.2pt; margin-top:14px;">Entrega el espacio / Firma EL TITULAR: ___________________________ &nbsp;&nbsp;&nbsp; Recibe equipo / Firma EL OPERADOR: ___________________________</p>
    </div>
  </div>
</body>
</html>`;

        const win = window.open('', '_blank', 'width=980,height=820');
        if (!win) {
            alert('Permite las ventanas emergentes del navegador para visualizar y descargar el Contrato PDF.');
            return false;
        }
        win.document.open();
        win.document.write(htmlDoc);
        win.document.close();
        return true;
    }

    window.SnackeandoContractEngine = {
        OPERATOR_LEGAL_CONFIG,
        REQUIRED_TITULAR_FIELDS,
        REQUIRED_KYC_DOCS,
        validateClientContractReadiness,
        buildKycRequestWhatsAppText,
        openArmoredContractPrintView
    };
})();
