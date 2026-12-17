/* ==========================================================================
   SNACKEANDO COMERCIAL — PULSO B2B CONTROL ENGINE
   Bloque 1: Dashboard Ejecutivo, Agenda de Seguimientos, Bandeja "Por Validar"
   Bloque 2: Embudo Kanban/Tabla, Anti-duplicados, Importador Lerma/Ocoyoacac,
             Expediente 4 Pestañas, Auto-bitácora Kit Mail
   Bloque 3: Cartera Activa, Bóveda Legal (KYC/Contratos/Fotos), Activos (assets_leasing)
   ========================================================================== */

(function () {
    'use strict';

    const PIPELINE_STAGES = [
        'Prospección Inicial',
        'Visita Técnica / Recorrido',
        'Propuesta / En Negociación',
        'Contrato / KYC en Trámite',
        'Máquina Colocada · Onboarding'
    ];

    const KANBAN_STAGES = PIPELINE_STAGES.slice(0, 4);

    const SELLER_DISPLAY_NAMES = {
        'rcuenca@grupovelaluz.com': 'Rogelio Cuenca'
    };

    function getSellerDisplayName(raw) {
        const s = String(raw || '').trim();
        if (!s || s === 'Equipo Comercial') return 'Sin asignar';
        const low = s.toLowerCase();
        if (SELLER_DISPLAY_NAMES[low]) return SELLER_DISPLAY_NAMES[low];
        return s;
    }

    function isDirectorRep(raw) {
        const disp = getSellerDisplayName(raw).toLowerCase();
        if (disp === 'dirección / cuenta directa' || disp === 'miguel mendez') return true;
        return (allUsersList || []).some(u => u.role === 'Administrador' && getSellerDisplayName(u.username).toLowerCase() === disp);
    }

    function getOfficialSellers() {
        const sellers = (allUsersList || [])
            .filter(u => u.role === 'Vendedor')
            .map(u => getSellerDisplayName(u.username))
            .filter(Boolean);
        const merged = [...new Set([...sellers, 'Eduardo', 'Rogelio Cuenca'])];
        return merged;
    }

    function buildSalesRepOptionsHtml(currentVal) {
        const curDisp = getSellerDisplayName(currentVal);
        const sellers = getOfficialSellers();
        const opts = [
            ...sellers.map(s => `<option value="${escapeHtml(s)}" ${curDisp.toLowerCase() === s.toLowerCase() ? 'selected' : ''}>${escapeHtml(s)} (Ejecutivo)</option>`),
            `<option value="Dirección / Cuenta Directa" ${isDirectorRep(currentVal) ? 'selected' : ''}>Dirección / Cuenta Directa</option>`,
            `<option value="Sin asignar" ${curDisp === 'Sin asignar' ? 'selected' : ''}>Sin asignar</option>`
        ];
        const known = new Set([...sellers.map(s => s.toLowerCase()), 'dirección / cuenta directa', 'sin asignar']);
        if (curDisp && !known.has(curDisp.toLowerCase()) && !isDirectorRep(curDisp)) {
            opts.unshift(`<option value="${escapeHtml(curDisp)}" selected>${escapeHtml(curDisp)}</option>`);
        }
        return opts.join('');
    }

    function hasSignedContract(c) {
        return Boolean(c && (c.contract_signed || (c.vault_docs && c.vault_docs.contrato)));
    }

    function canMoveToPlaced(c) {
        if (!c) return false;
        if (c.contract_exception_approved) return true;
        return hasSignedContract(c) && getClientAssignedAssets(c).length > 0;
    }

    const STAGE_SHORT = {
        'Prospección Inicial': '1- Prospección',
        'Visita Técnica / Recorrido': '2- Visita Técnica',
        'Propuesta / En Negociación': '3- Negociación',
        'Contrato / KYC en Trámite': '4- Contrato / KYC',
        'Máquina Colocada · Onboarding': '5- Colocada / Activo',
        'Pausado / Descartado': '6- Pausado / Descartado'
    };

    const STAGE_DEFAULTS = {
        'Prospección Inicial': { action: 'Enviar Kit Comercial / primer contacto', days: 3, slaDays: 7 },
        'Visita Técnica / Recorrido': { action: 'Confirmar cita y recorrido técnico en planta', days: 3, slaDays: 4 },
        'Propuesta / En Negociación': { action: 'Validar propuesta y definir cantidad de máquinas', days: 3, slaDays: 4 },
        'Contrato / KYC en Trámite': { action: 'Recabar documentos KYC y firma de contrato', days: 4, slaDays: 5 },
        'Máquina Colocada · Onboarding': { action: '', days: 0, slaDays: 0 },
        'Pausado / Descartado': { action: '', days: 0, slaDays: 0 }
    };

    const CLOSING_STAGES = new Set([
        'Visita Técnica / Recorrido',
        'Propuesta / En Negociación',
        'Contrato / KYC en Trámite'
    ]);

    function getStageDefaultFollowup(stage) {
        const def = STAGE_DEFAULTS[stage];
        if (!def || !def.days) return { next_action: '', next_action_date: '' };
        return {
            next_action: def.action,
            next_action_date: addDaysIso(def.days)
        };
    }

    function isStaleStage1Action(text) {
        return /enviar kit|kit enviado|seguimiento correo|seguimiento a correo/i.test(String(text || ''));
    }

    function getLastActivityDays(c) {
        const today = todayIso();
        const logs = Array.isArray(c && c.activity_log) ? c.activity_log : [];
        const latestIso = (logs[0] && logs[0].ts) || (c && (c.updated_at || c.created_at)) || today;
        const d = daysBetween(String(latestIso).slice(0, 10), today);
        return Math.max(0, d === null ? 0 : d);
    }

    const VAULT_DOC_TYPES = [
        { key: 'csf', label: 'Constancia de Situación Fiscal (CSF)', kycFlag: 'kyc_csf', required: true },
        { key: 'acta_poder', label: 'Acta Constitutiva y Poder Rep. Legal', kycFlag: 'kyc_acta', required: true },
        { key: 'ine', label: 'INE Representante Legal', kycFlag: 'kyc_ine', required: true },
        { key: 'domicilio', label: 'Comprobante de Domicilio Planta', kycFlag: 'kyc_domicilio', required: true },
        { key: 'contrato', label: 'Contrato Comodato / Servicio Firmado', kycFlag: null, required: true },
        { key: 'acta_entrega', label: 'Acta de Entrega-Recepción de Equipo', kycFlag: null, required: false },
        { key: 'fotos_sitio', label: 'Evidencia Fotográfica del Punto (110V / Sitio)', kycFlag: null, required: false },
        { key: 'poder_notarial', label: 'Poder Notarial del Rep. Legal (archivo adicional)', kycFlag: null, required: false }
    ];

    let activePulsoView = 'dashboard';
    let activeDossierId = null;
    let activeDossierTab = 'resumen';
    let pipelineMode = 'kanban'; // 'kanban' | 'table'
    let pipelineFilters = { stage: 'ALL', risk: 'ALL', rep: 'ALL', search: '' };
    let allAssetsLeasing = [];
    let assetsLoadedOnce = false;
    let allUsersList = [];
    let pulsoTrendChart = null;
    let importPreviewRows = [];
    let kitMailCurrentClientId = null;

    // ------------------------------------------------------------------
    // 1. HELPERS DE FECHA, ETAPA, RIESGO Y DUPLICADOS
    // ------------------------------------------------------------------
    function todayIso() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function addDaysIso(days) {
        const d = new Date();
        d.setDate(d.getDate() + days);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function currentMonthIso() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    function daysBetween(isoA, isoB) {
        if (!isoA || !isoB) return null;
        const a = new Date(isoA.slice(0, 10) + 'T00:00:00');
        const b = new Date(isoB.slice(0, 10) + 'T00:00:00');
        if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
        return Math.round((b - a) / 86400000);
    }

    function formatShortDate(iso) {
        if (!iso) return '—';
        const s = iso.slice(0, 10);
        const parts = s.split('-');
        if (parts.length !== 3) return s;
        const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
        const mi = parseInt(parts[1], 10) - 1;
        return `${parts[2]}-${months[mi] || parts[1]}`;
    }

    function canonicalStage(stageStr, classification) {
        const s = (stageStr || '').toLowerCase();
        if (s.includes('paus') || s.includes('descart') || s.includes('cancel')) return 'Pausado / Descartado';
        if (s.includes('colocada') || s.includes('onboarding') || s.includes('activo') || s.includes('instalad')) {
            return 'Máquina Colocada · Onboarding';
        }
        if (s.includes('contrato') || s.includes('kyc') || s.includes('firma')) {
            return 'Contrato / KYC en Trámite';
        }
        if (s.includes('propuesta') || s.includes('negoci') || s.includes('cotiz')) {
            return 'Propuesta / En Negociación';
        }
        if (s.includes('visita') || s.includes('recorrido') || s.includes('levantamiento')) {
            return 'Visita Técnica / Recorrido';
        }
        if (classification === 'Cliente Contratado') return 'Máquina Colocada · Onboarding';
        return 'Prospección Inicial';
    }

    function computeClientRisk(c) {
        const stage = canonicalStage(c.stage, c.classification);
        if (stage === 'Pausado / Descartado') {
            return { key: 'detenido', label: 'Detenido', emoji: '⛔', badge: 'p-badge-slate' };
        }
        if (stage === 'Máquina Colocada · Onboarding') {
            return { key: 'cerrado', label: 'Cerrado / Activo', emoji: '✅', badge: 'p-badge-emerald' };
        }

        const today = todayIso();
        const lastDays = getLastActivityDays(c);

        if (CLOSING_STAGES.has(stage)) {
            if (c.next_action_date) {
                const diff = daysBetween(today, c.next_action_date);
                if (diff !== null) {
                    if (diff < 0) return { key: 'atraso', label: `Vencido (${Math.abs(diff)}d)`, emoji: '🔥', badge: 'p-badge-red' };
                    if (diff === 0) return { key: 'pronto', label: 'Para Hoy', emoji: '🟡', badge: 'p-badge-amber' };
                    if (diff <= 2) return { key: 'pronto', label: `En ${diff * 24}h`, emoji: '🟡', badge: 'p-badge-amber' };
                    return { key: 'entiempo', label: 'En Seguimiento', emoji: '🟢', badge: 'p-badge-emerald' };
                }
            }
            const sla = (STAGE_DEFAULTS[stage] && STAGE_DEFAULTS[stage].slaDays) || 5;
            if (lastDays > sla) {
                return { key: 'pronto', label: `Sin mov. (${lastDays}d)`, emoji: '🟡', badge: 'p-badge-amber' };
            }
            return { key: 'entiempo', label: 'En Espera Cliente', emoji: '🟢', badge: 'p-badge-emerald' };
        }

        // Etapa 1 (Prospección Inicial): nunca dispara alerta roja crítica de cierre
        if (lastDays > 14) {
            return { key: 'detenido', label: 'Sin toque >14d', emoji: '⛔', badge: 'p-badge-slate' };
        }
        if (lastDays > 7 || (c.next_action_date && c.next_action_date <= today)) {
            return { key: 'pronto', label: 'Por contactar', emoji: '🟡', badge: 'p-badge-amber' };
        }
        return { key: 'entiempo', label: 'En Prospección', emoji: '🟢', badge: 'p-badge-emerald' };
    }

    function computeValidationReasons(c) {
        const reasons = [];
        const stage = canonicalStage(c.stage, c.classification);
        const hc = parseInt(c.headcount, 10) || 0;
        if (hc > 0 && hc < 150 && !c.icp_approved) {
            reasons.push(`Excepción ICP (${hc} emp. < 150)`);
        }
        if (c.client_submitted_at && !c.submission_reviewed) {
            reasons.push('Ficha enviada por cliente por revisar');
        }
        const isSigned = Boolean(c.contract_signed) || (c.contract_status || '').toLowerCase().includes('firmado');
        if (stage === 'Máquina Colocada · Onboarding' && !isSigned) {
            reasons.push('Máquina colocada sin contrato firmado');
        }
        if (stage === 'Máquina Colocada · Onboarding' && getClientAssignedAssets(c).length === 0) {
            reasons.push('Colocada sin activo asignado');
        }
        return reasons;
    }

    function getClientAssignedAssets(client) {
        if (!client) return [];
        const cKey = normalizeCompanyKey(client.company_name);
        const cNameLow = (client.company_name || '').trim().toLowerCase();
        const idsSet = new Set(
            String(client.machine_ids || '')
                .split(/[,;\s]+/)
                .map(s => s.trim().toLowerCase())
                .filter(Boolean)
        );
        return allAssetsLeasing.filter(a => {
            const ac = (a.assigned_client || '').trim();
            if (ac) {
                const aLow = ac.toLowerCase();
                if (cNameLow && (aLow === cNameLow || aLow.includes(cNameLow) || cNameLow.includes(aLow))) return true;
                if (cKey && normalizeCompanyKey(ac) === cKey) return true;
            }
            if (a.id && idsSet.has(a.id.toLowerCase())) return true;
            return false;
        });
    }

    function findClientForAsset(asset) {
        if (!asset || !asset.assigned_client) return null;
        const aLow = asset.assigned_client.trim().toLowerCase();
        const aKey = normalizeCompanyKey(asset.assigned_client);
        return allB2bClients.find(c => {
            const cLow = (c.company_name || '').trim().toLowerCase();
            if (!cLow) return false;
            return cLow === aLow || cLow.includes(aLow) || aLow.includes(cLow) || (aKey && normalizeCompanyKey(c.company_name) === aKey);
        }) || null;
    }

    async function syncClientsWithAssets(clientNamesHint) {
        const hints = new Set((clientNamesHint || []).filter(Boolean).map(s => normalizeCompanyKey(s)));
        for (const c of allB2bClients) {
            const cKey = normalizeCompanyKey(c.company_name);
            if (hints.size > 0 && !hints.has(cKey)) continue;
            const linkedIds = allAssetsLeasing
                .filter(a => {
                    const ac = (a.assigned_client || '').trim();
                    if (!ac) return false;
                    return ac.toLowerCase() === (c.company_name || '').trim().toLowerCase() || (cKey && normalizeCompanyKey(ac) === cKey);
                })
                .map(a => a.id)
                .join(', ');
            if (linkedIds !== (c.machine_ids || '').trim() && (linkedIds || hints.has(cKey))) {
                const updated = normalizeClientRecord({
                    ...c,
                    updated_at: new Date().toISOString(),
                    machine_ids: linkedIds
                });
                try {
                    await persistClientRecord(updated);
                } catch (err) {
                    console.warn('Error sincronizando machine_ids:', err);
                }
            }
        }
    }

    function normalizeCompanyKey(str) {
        return String(str || '')
            .toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/\b(s\.?\s*a\.?\s*de\s*c\.?\s*v\.?|s\.?\s*de\s*r\.?\s*l\.?|s\.?\s*a\.?|s\.?\s*c\.?|planta|industrial|grupo|mexico)\b/g, '')
            .replace(/[^a-z0-9]/g, '');
    }

    function findDuplicateClient(companyName, rfc, excludeId) {
        const key = normalizeCompanyKey(companyName);
        const rfcNorm = (rfc || '').trim().toUpperCase();
        return allB2bClients.find(c => {
            if (excludeId && c.id === excludeId) return false;
            if (rfcNorm && c.rfc && c.rfc.trim().toUpperCase() === rfcNorm) return true;
            if (key && normalizeCompanyKey(c.company_name) === key) return true;
            return false;
        }) || null;
    }

    function calcContractEndDate(startIso, months) {
        if (!startIso) return '';
        const d = new Date(startIso + 'T00:00:00');
        if (isNaN(d.getTime())) return '';
        d.setMonth(d.getMonth() + (parseInt(months, 10) || 12));
        return d.toISOString().slice(0, 10);
    }

    function getClientVaultCount(c) {
        const docs = c.vault_docs || {};
        let count = 0;
        VAULT_DOC_TYPES.slice(0, 4).forEach(t => {
            if (docs[t.key] || c[t.kycFlag]) count++;
        });
        return count;
    }

    function getClientScreenStatus(c, monthStr) {
        const m = monthStr || currentMonthIso();
        const logs = Array.isArray(c.screen_monthly_log) ? c.screen_monthly_log : [];
        return logs.find(x => x.month === m) || { month: m, status: 'Pendiente', topic: '', updated_at: '' };
    }

    function addActivityEntry(rec, type, note) {
        const log = Array.isArray(rec.activity_log) ? [...rec.activity_log] : [];
        log.unshift({
            id: genUuid(),
            ts: new Date().toISOString(),
            type: type || 'Nota',
            note: note || '',
            author: (currentAdmin && currentAdmin.username) || currentUserRole || 'Equipo Comercial'
        });
        rec.activity_log = log.slice(0, 80);
    }

    // ------------------------------------------------------------------
    // 2. THEME (DAY / NIGHT) & NAVIGATION SHELL
    // ------------------------------------------------------------------
    window.initPulsoTheme = function () {
        const saved = localStorage.getItem('snackeando_theme') || 'light';
        document.body.classList.toggle('theme-dark', saved === 'dark');
        updateThemeButtonLabel();
    };

    window.togglePulsoTheme = function () {
        const isDark = document.body.classList.toggle('theme-dark');
        localStorage.setItem('snackeando_theme', isDark ? 'dark' : 'light');
        updateThemeButtonLabel();
        if (activePulsoView === 'dashboard') renderPulsoDashboard();
        if (window.lucide) lucide.createIcons();
    };

    function updateThemeButtonLabel() {
        const btn = document.getElementById('pulso-theme-btn');
        if (!btn) return;
        const isDark = document.body.classList.contains('theme-dark');
        btn.innerHTML = isDark
            ? '<i data-lucide="sun" style="width:14px;height:14px;"></i> Modo Día'
            : '<i data-lucide="moon" style="width:14px;height:14px;"></i> Modo Noche';
    }

    window.togglePulsoMobileSidebar = function () {
        const sbEl = document.getElementById('pulso-sidebar');
        if (sbEl) sbEl.classList.toggle('open');
    };

    const VIEW_META = {
        dashboard: { title: 'Dashboard Ejecutivo Comercial', sub: 'Telemetría del embudo B2B, seguimiento a compromisos y estado de activos.' },
        agenda: { title: 'Agenda de Seguimientos y Toques', sub: 'Oportunidades en cierre (Etapas 2–4) separadas de la cola de prospección (Etapa 1).' },
        validar: { title: 'Bandeja "Por Validar"', sub: 'Excepciones ICP (<150 empleados), fichas nuevas de clientes y contratos pendientes.' },
        embudo: { title: 'Embudo Comercial B2B', sub: 'Control visual por etapa en Kanban o tabla ejecutiva con filtros rápidos.' },
        cartera: { title: 'Cartera de Clientes Activos', sub: 'Seguimiento comercial post-colocación, renovaciones a 12 meses y pantalla digital.' },
        kit: { title: 'Kit Comercial y Prospección Zoho Mail', sub: 'Envío de Video, Tríptico y Comparativo de 37 precios con registro automático en bitácora.' },
        'base-clientes': { title: 'Base Maestra de Clientes y Leads (Exportar)', sub: 'Directorio maestro unificado (Embudo + Cartera Activa) para búsqueda masiva y exportación a Excel/CSV.' },
        directorio: { title: 'Directorio Industrial +100 Empleados', sub: 'Base resumida en vivo desde Google Sheets (Toluca 2000, Toluca, Lerma y Ocoyoacac) con teléfono, correo y pase al embudo.' },
        boveda: { title: 'Bóveda Legal, KYC y Evidencias', sub: 'Resguardo de CSF, Acta/Poder, INE, Comprobante, Contratos y Fotos de punto 110V.' },
        activos: { title: 'Relación de Activos y Máquinas Vending', sub: 'Registro de flota propia/arrendada, asignación directa a clientes y control de máquinas pendientes.' },
        dossier: { title: 'Expediente Comercial de Cuenta', sub: 'Resumen, bitácora, factibilidad técnica, bóveda documental y activos asignados.' },
        talento: { title: 'Evaluación de Vendedores y Talento', sub: 'Pruebas psicométricas, SJT B2B, diagnóstico anti-copiado y análisis clínico de CV.' },
        usuarios: { title: 'Usuarios, Roles y Permisos', sub: 'Administración de cuentas Administrador, Vendedor y Lector en Supabase.' }
    };

    window.switchPulsoView = function (viewName) {
        const isSeller = currentUserRole === 'Vendedor';
        if (isSeller && (viewName === 'talento' || viewName === 'usuarios')) {
            viewName = 'dashboard';
        }
        activePulsoView = viewName;

        // Close mobile sidebar
        const sbEl = document.getElementById('pulso-sidebar');
        if (sbEl) sbEl.classList.remove('open');

        // Highlight nav item
        document.querySelectorAll('.pulso-nav-item[data-pview]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-pview') === viewName);
        });

        // Show active view panel
        document.querySelectorAll('.pulso-view-panel').forEach(panel => {
            panel.classList.toggle('hidden', panel.id !== `pview-${viewName}`);
        });

        const meta = VIEW_META[viewName] || VIEW_META.dashboard;
        const titleEl = document.getElementById('pulso-header-title');
        const subEl = document.getElementById('pulso-header-sub');
        if (titleEl) titleEl.innerText = meta.title;
        if (subEl) subEl.innerText = meta.sub;

        renderActivePulsoView();
        if (window.lucide) lucide.createIcons();
    };

    async function loadUsersListSilent() {
        try {
            if (!sb) return;
            const { data, error } = await sb.from('snackeando_users').select('id,username,role');
            if (!error && Array.isArray(data)) {
                allUsersList = data;
                if (activePulsoView === 'dashboard' || activePulsoView === 'embudo') {
                    renderActivePulsoView();
                }
            }
        } catch (_) { }
    }

    window.initPulsoApp = async function () {
        window.initPulsoTheme();
        applyPulsoRoleAccess();
        updateSidebarUserCard();

        if (!assetsLoadedOnce) {
            await loadAssetsLeasingData(false);
        }
        if (!directory100Loaded && !directory100Loading) {
            loadDirectory100Data(false);
        }
        loadUsersListSilent();
        updateSidebarCounters();

        if (currentUserRole === 'Vendedor' && (activePulsoView === 'talento' || activePulsoView === 'usuarios')) {
            activePulsoView = 'dashboard';
        }
        window.switchPulsoView(activePulsoView || 'dashboard');
    };

    window.refreshPulsoIfReady = function () {
        if (!document.body.classList.contains('pulso-shell-active')) return;
        updateSidebarCounters();
        renderActivePulsoView();
        if (window.lucide) lucide.createIcons();
    };

    function applyPulsoRoleAccess() {
        const isSeller = currentUserRole === 'Vendedor';
        const govBlock = document.getElementById('pulso-nav-group-gobierno');
        if (govBlock) govBlock.classList.toggle('hidden', isSeller);
    }

    function updateSidebarUserCard() {
        const uEl = document.getElementById('pulso-user-name');
        const rEl = document.getElementById('pulso-user-role');
        if (uEl) uEl.innerText = (currentAdmin && currentAdmin.username) ? currentAdmin.username : 'Usuario';
        if (rEl) rEl.innerText = currentUserRole || 'Equipo';
    }

    function updateSidebarCounters() {
        const activeLeads = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) !== 'Máquina Colocada · Onboarding' && canonicalStage(c.stage, c.classification) !== 'Pausado / Descartado');
        const overdueCount = allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            return CLOSING_STAGES.has(st) && computeClientRisk(c).key === 'atraso';
        }).length;
        const valCount = allB2bClients.filter(c => computeValidationReasons(c).length > 0).length;
        const activeClientsCount = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding').length;
        const availMachines = allAssetsLeasing.filter(a => !a.assigned_client || ['recibida', 'disponible', 'almacen'].includes((a.status || '').toLowerCase())).length;
        const placedMissingAsset = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding' && getClientAssignedAssets(c).length === 0).length;

        const setPill = (id, val, mode) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.innerText = val;
            el.classList.remove('alert', 'warn');
            if (val > 0 && mode === 'alert') el.classList.add('alert');
            if (val > 0 && mode === 'warn') el.classList.add('warn');
        };

        setPill('nav-pill-agenda', overdueCount, 'alert');
        setPill('nav-pill-validar', valCount, 'warn');
        setPill('nav-pill-embudo', activeLeads.length, '');
        setPill('nav-pill-cartera', activeClientsCount, '');
        setPill('nav-pill-base-clientes', allB2bClients.length, '');
        setPill('nav-pill-directorio', allDirectory100.length, '');
        setPill('nav-pill-activos', placedMissingAsset > 0 ? placedMissingAsset : (availMachines || allAssetsLeasing.length), placedMissingAsset > 0 ? 'alert' : '');
        const candsCount = typeof allCandidates !== 'undefined' ? allCandidates.length : 0;
        setPill('nav-pill-talento', candsCount, '');
    }

    function renderActivePulsoView() {
        switch (activePulsoView) {
            case 'dashboard': renderPulsoDashboard(); break;
            case 'agenda': renderAgendaView(); break;
            case 'validar': renderValidationInbox(); break;
            case 'embudo': renderPipelineView(); break;
            case 'cartera': renderPortfolioView(); break;
            case 'kit': renderKitModuleView(); break;
            case 'base-clientes': renderBaseClientsView(); break;
            case 'directorio': renderDirectory100View(); break;
            case 'boveda': renderVaultGlobalView(); break;
            case 'activos': renderAssetsView(); break;
            case 'dossier': renderAccountDossierView(); break;
            case 'usuarios': renderUsersManagementView(); break;
            case 'talento': break; // Managed natively by admin-module-talent
        }
    }

    window.onPulsoGlobalSearch = function (val) {
        pipelineFilters.search = (val || '').trim().toLowerCase();
        if (activePulsoView !== 'embudo' && pipelineFilters.search.length >= 2) {
            window.switchPulsoView('embudo');
        } else if (activePulsoView === 'embudo') {
            renderPipelineView();
        }
    };

    window.openFilterPipeline = function (stage, risk) {
        pipelineFilters.stage = stage || 'ALL';
        pipelineFilters.risk = risk || 'ALL';
        window.switchPulsoView('embudo');
    };

    // ------------------------------------------------------------------
    // 3. BLOQUE 1 — DASHBOARD COMERCIAL, AGENDA & BANDEJA POR VALIDAR
    // ------------------------------------------------------------------
    function renderPulsoDashboard() {
        const container = document.getElementById('pview-dashboard');
        if (!container) return;

        const openLeads = allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            return st !== 'Máquina Colocada · Onboarding' && st !== 'Pausado / Descartado';
        });
        const placedClients = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding');
        const overdueList = allB2bClients.filter(c => computeClientRisk(c).key === 'atraso');
        const validateList = allB2bClients.filter(c => computeValidationReasons(c).length > 0);
        const avgPct = allB2bClients.length > 0
            ? Math.round(allB2bClients.reduce((s, c) => s + (c.completion_pct || 0), 0) / allB2bClients.length)
            : 0;
        const availMachines = allAssetsLeasing.filter(a => ['recibida', 'disponible', 'almacen'].includes((a.status || '').toLowerCase())).length;

        // Build Stage Strip Cards (4 Embudo stages + Cartera Activa)
        const embudoStripCards = KANBAN_STAGES.map(stName => {
            const items = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === stName);
            const avg = items.length ? Math.round(items.reduce((s, c) => s + (c.completion_pct || 0), 0) / items.length) : 0;
            const share = allB2bClients.length ? Math.round((items.length / allB2bClients.length) * 100) : 0;
            return `
                <div class="p-stage-mini" onclick="openFilterPipeline('${escapeHtml(stName)}', 'ALL')">
                    <div class="p-stage-mini-top">
                        <span>${escapeHtml(STAGE_SHORT[stName] || stName)}</span>
                        <span class="p-stage-mini-pct">${items.length ? avg + '%' : share + '%'}</span>
                    </div>
                    <div class="p-kpi-bar"><span style="width:${items.length ? avg : 0}%;"></span></div>
                    <div style="font-size:0.72rem; color:var(--p-muted); display:flex; justify-content:space-between;">
                        <span>${items.length} cuenta${items.length === 1 ? '' : 's'}</span>
                        <span>Clic para filtrar</span>
                    </div>
                </div>
            `;
        }).join('');
        const carteraPct = allB2bClients.length ? Math.round((placedClients.length / allB2bClients.length) * 100) : 0;
        const stageCardsHtml = embudoStripCards + `
            <div class="p-stage-mini" style="border-color:rgba(16,185,129,0.45);" onclick="switchPulsoView('cartera')">
                <div class="p-stage-mini-top">
                    <span style="color:#047857;">✓ Cartera Activa</span>
                    <span class="p-stage-mini-pct" style="color:#047857;">${placedClients.length}</span>
                </div>
                <div class="p-kpi-bar"><span style="width:${Math.max(10, carteraPct)}%; background:linear-gradient(90deg,#10b981,#34d399);"></span></div>
                <div style="font-size:0.72rem; color:var(--p-muted); display:flex; justify-content:space-between;">
                    <span>Instaladas en operación</span>
                    <span>Ver Cartera →</span>
                </div>
            </div>
        `;

        // Build Official Executive Scoreboard (Separado de Dirección / Sin asignar)
        const sellers = getOfficialSellers();
        const sellerMap = {};
        sellers.forEach(s => {
            sellerMap[s.toLowerCase()] = { name: s, e1: 0, closing: 0, placed: 0, machines: 0, touches7d: 0, overdue: 0, total: 0 };
        });
        const directStats = { count: 0, placed: 0, machines: 0 };
        const unassignedClients = [];
        const cutoff7d = addDaysIso(-7);

        allB2bClients.forEach(c => {
            const st = canonicalStage(c.stage, c.classification);
            const rawRep = c.sales_rep;
            const dispRep = getSellerDisplayName(rawRep);
            const isPlaced = st === 'Máquina Colocada · Onboarding';
            const isPaused = st === 'Pausado / Descartado';
            const machCnt = Math.max(0, getClientAssignedAssets(c).length || parseInt(c.planned_machines, 10) || 0);

            if (isDirectorRep(rawRep)) {
                directStats.count++;
                if (isPlaced) {
                    directStats.placed++;
                    directStats.machines += machCnt;
                }
                return;
            }
            if (dispRep === 'Sin asignar') {
                unassignedClients.push(c);
                return;
            }
            const k = dispRep.toLowerCase();
            if (!sellerMap[k]) {
                sellerMap[k] = { name: dispRep, e1: 0, closing: 0, placed: 0, machines: 0, touches7d: 0, overdue: 0, total: 0 };
            }
            const entry = sellerMap[k];
            entry.total++;
            if (st === 'Prospección Inicial') entry.e1++;
            else if (CLOSING_STAGES.has(st)) entry.closing++;
            else if (isPlaced) {
                entry.placed++;
                entry.machines += machCnt;
            }
            if (!isPlaced && !isPaused && CLOSING_STAGES.has(st) && computeClientRisk(c).key === 'atraso') {
                entry.overdue++;
            }
            const logs = Array.isArray(c.activity_log) ? c.activity_log : [];
            if (logs.some(l => String(l.ts || '').slice(0, 10) >= cutoff7d)) {
                entry.touches7d++;
            }
        });

        const sellersArr = Object.values(sellerMap).sort((a, b) => (b.placed * 100 + b.closing * 10 + b.total) - (a.placed * 100 + a.closing * 10 + a.total));
        const scorecardHtml = `
            ${sellersArr.map(r => {
                const activeCount = r.e1 + r.closing + r.placed;
                const progressPct = activeCount > 0 ? Math.min(100, Math.round(((r.closing + r.placed * 2) / (activeCount * 2)) * 100)) : 0;
                return `
                    <div class="p-score-item">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
                            <strong style="font-size:0.85rem; color:var(--p-text);">${escapeHtml(r.name)}</strong>
                            <div style="display:flex; align-items:center; gap:6px;">
                                ${r.overdue > 0 ? `<span class="p-badge p-badge-red">${r.overdue} vencidos</span>` : `<span class="p-badge p-badge-emerald">Al día</span>`}
                                <span class="p-badge p-badge-indigo">${r.touches7d} toques 7d</span>
                            </div>
                        </div>
                        <div class="p-kpi-bar" style="margin:4px 0 6px;"><span style="width:${progressPct}%; background:linear-gradient(90deg,#4f46e5,#10b981);"></span></div>
                        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; font-size:0.72rem; color:var(--p-muted);">
                            <span>Prospección (E1): <strong>${r.e1}</strong> · Cierre (E2–4): <strong>${r.closing}</strong></span>
                            <span>Instaladas: <strong>${r.placed}</strong> (${r.machines} máq.)</span>
                        </div>
                    </div>
                `;
            }).join('')}
            <div style="border-top:1px dashed var(--p-border); margin-top:8px; padding-top:8px; display:flex; flex-direction:column; gap:6px; font-size:0.74rem; color:var(--p-text-secondary);">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span>🛡️ <strong>Dirección / Cuenta Directa</strong> <span style="color:var(--p-muted);">(no compite en score)</span></span>
                    <span><strong>${directStats.count}</strong> cta(s) · <strong>${directStats.placed}</strong> colocada(s)</span>
                </div>
                ${unassignedClients.length ? `
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                        <span style="color:#b45309;">⚠️ <strong>Sin ejecutivo asignado (${unassignedClients.length}):</strong> ${escapeHtml(unassignedClients.map(x => x.company_name).slice(0, 3).join(', '))}</span>
                        <button type="button" class="p-btn p-btn-xs" onclick="openLeadQuickDrawer('${unassignedClients[0].id}')">Asignar</button>
                    </div>
                ` : ''}
            </div>
        `;

        // Build Heatmap Stage x Risk
        const heatmapRows = PIPELINE_STAGES.map(stName => {
            const items = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === stName);
            const counts = { atraso: 0, pronto: 0, entiempo: 0, detenido: 0, cerrado: 0 };
            items.forEach(c => { counts[computeClientRisk(c).key]++; });
            const cell = (riskKey, cls) => {
                const v = counts[riskKey];
                return `<td><span class="p-hm-cell ${v > 0 ? cls : 'p-hm-zero'}" onclick="openFilterPipeline('${escapeHtml(stName)}','${riskKey}')">${v}</span></td>`;
            };
            return `
                <tr>
                    <td>${escapeHtml(STAGE_SHORT[stName] || stName)}</td>
                    ${cell('atraso', 'p-hm-red')}
                    ${cell('pronto', 'p-hm-amber')}
                    ${cell('entiempo', 'p-hm-green')}
                    ${cell('detenido', 'p-hm-slate')}
                    ${cell('cerrado', 'p-hm-blue')}
                </tr>
            `;
        }).join('');

        container.innerHTML = `
            <div class="p-kpi-grid">
                <div class="p-kpi-card" onclick="openFilterPipeline('ALL','ALL')">
                    <div class="p-kpi-top">
                        <span class="p-kpi-label">Leads Activos en Embudo</span>
                        <div class="p-kpi-icon"><i data-lucide="kanban" style="width:16px;height:16px;"></i></div>
                    </div>
                    <div class="p-kpi-val">${openLeads.length}</div>
                    <div class="p-kpi-sub">${placedClients.length} colocadas · ${allB2bClients.length} cuentas totales</div>
                </div>

                <div class="p-kpi-card ${overdueList.length > 0 ? 'danger-tint' : ''}" onclick="switchPulsoView('agenda')">
                    <div class="p-kpi-top">
                        <span class="p-kpi-label" style="${overdueList.length > 0 ? 'color:#dc2626;' : ''}">En Atraso Crítico</span>
                        <div class="p-kpi-icon" style="${overdueList.length > 0 ? 'background:rgba(239,68,68,0.12);color:#dc2626;' : ''}"><i data-lucide="alert-triangle" style="width:16px;height:16px;"></i></div>
                    </div>
                    <div class="p-kpi-val" style="${overdueList.length > 0 ? 'color:#dc2626;' : ''}">${overdueList.length}</div>
                    <div class="p-kpi-sub">Superaron fecha compromiso o sin seguimiento</div>
                </div>

                <div class="p-kpi-card" onclick="switchPulsoView('validar')">
                    <div class="p-kpi-top">
                        <span class="p-kpi-label">Bandeja "Por Validar"</span>
                        <div class="p-kpi-icon" style="color:var(--p-indigo);"><i data-lucide="shield-check" style="width:16px;height:16px;"></i></div>
                    </div>
                    <div class="p-kpi-val">${validateList.length}</div>
                    <div class="p-kpi-sub">Excepciones ICP &lt;150, fichas cliente y contratos</div>
                </div>

                <div class="p-kpi-card" onclick="switchPulsoView('activos')">
                    <div class="p-kpi-top">
                        <span class="p-kpi-label">Avance Expedientes / Flota</span>
                        <div class="p-kpi-icon" style="color:var(--p-emerald);"><i data-lucide="trending-up" style="width:16px;height:16px;"></i></div>
                    </div>
                    <div class="p-kpi-val">${avgPct}%</div>
                    <div class="p-kpi-bar"><span style="width:${avgPct}%;"></span></div>
                    <div class="p-kpi-sub">${availMachines} máquinas listas p/ colocar (${allAssetsLeasing.length} en flota)</div>
                </div>
            </div>

            <div class="p-stage-strip-wrap">
                <div class="p-section-head">
                    <span class="p-section-title"><i data-lucide="layers" style="width:14px;height:14px;color:var(--p-indigo);"></i> Avance Global por Etapa Comercial</span>
                    <span class="p-section-sub">Porcentaje promedio de expediente completo y volumen por etapa. Haz clic para filtrar embudo.</span>
                </div>
                <div class="p-stage-strip">${stageCardsHtml}</div>
            </div>

            <div class="p-intel-grid">
                <div class="p-card">
                    <div class="p-section-head">
                        <span class="p-section-title"><i data-lucide="award" style="width:14px;height:14px;color:var(--p-amber);"></i> Scorecard por Ejecutivo</span>
                        <span class="p-section-sub">Avance / Atrasos</span>
                    </div>
                    ${scorecardHtml}
                </div>

                <div class="p-card">
                    <div class="p-section-head">
                        <span class="p-section-title"><i data-lucide="activity" style="width:14px;height:14px;color:var(--p-cobalt);"></i> Tendencia Semanal (6 Sem.)</span>
                        <span class="p-section-sub">Entradas vs. Colocadas</span>
                    </div>
                    <div style="height:210px; position:relative;">
                        <canvas id="pulso-trend-chart"></canvas>
                    </div>
                </div>

                <div class="p-card">
                    <div class="p-section-head">
                        <span class="p-section-title"><i data-lucide="flame" style="width:14px;height:14px;color:#dc2626;"></i> Mapa de Calor (Etapa × Riesgo)</span>
                        <span class="p-section-sub">Clic para filtrar</span>
                    </div>
                    <div style="overflow-x:auto;">
                    <table class="p-heatmap-table">
                        <thead>
                            <tr>
                                <th>Etapa</th>
                                <th title="Atraso Crítico">🔥</th>
                                <th title="Vence <=48h">🟡</th>
                                <th title="En Tiempo">🟢</th>
                                <th title="Detenido">⛔</th>
                                <th title="Cerrado / Activo">✅</th>
                            </tr>
                        </thead>
                        <tbody>${heatmapRows}</tbody>
                    </table>
                    </div>
                </div>
            </div>
        `;

        renderWeeklyTrendChart();
    }

    function renderWeeklyTrendChart() {
        const canvas = document.getElementById('pulso-trend-chart');
        if (!canvas || typeof Chart === 'undefined') return;
        if (pulsoTrendChart) {
            pulsoTrendChart.destroy();
            pulsoTrendChart = null;
        }

        // Build last 6 weekly buckets ending today
        const labels = [];
        const entries = [];
        const closes = [];
        const now = new Date();
        const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

        for (let w = 5; w >= 0; w--) {
            const end = new Date(now);
            end.setDate(now.getDate() - w * 7);
            const start = new Date(end);
            start.setDate(end.getDate() - 6);
            const startIso = start.toISOString().slice(0, 10);
            const endIso = end.toISOString().slice(0, 10);

            labels.push(`${String(start.getDate()).padStart(2, '0')}-${months[start.getMonth()]}`);

            const ent = allB2bClients.filter(c => {
                const d = (c.created_at || '').slice(0, 10);
                return d >= startIso && d <= endIso;
            }).length;
            const cls = allB2bClients.filter(c => {
                const st = canonicalStage(c.stage, c.classification);
                if (st !== 'Máquina Colocada · Onboarding') return false;
                const d = (c.install_date || c.updated_at || '').slice(0, 10);
                return d >= startIso && d <= endIso;
            }).length;

            entries.push(ent);
            closes.push(cls);
        }

        const isDark = document.body.classList.contains('theme-dark');
        const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)';
        const tickColor = isDark ? '#94a3b8' : '#64748b';

        pulsoTrendChart = new Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: {
                labels,
                datasets: [
                    { label: 'Entradas', data: entries, backgroundColor: '#4f46e5', borderRadius: 6, barPercentage: 0.65 },
                    { label: 'Colocadas', data: closes, backgroundColor: '#10b981', borderRadius: 6, barPercentage: 0.65 }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top', labels: { color: tickColor, boxWidth: 10, font: { size: 11 } } }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { color: tickColor, font: { size: 11 } } },
                    y: { beginAtZero: true, ticks: { stepSize: 1, color: tickColor, font: { size: 11 } }, grid: { color: gridColor } }
                }
            }
        });
    }

    let agendaFilters = { search: '', stage: 'ALL', rep: 'ALL' };
    let agendaShowAllProspects = false;

    window.onAgendaFilterChange = function () {
        const activeEl = document.activeElement;
        const activeId = activeEl ? activeEl.id : '';
        const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
        const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

        agendaFilters.search = (document.getElementById('ag-search')?.value || '').trim().toLowerCase();
        agendaFilters.stage = document.getElementById('ag-stage')?.value || 'ALL';
        agendaFilters.rep = document.getElementById('ag-rep')?.value || 'ALL';
        renderAgendaView();

        if (activeId === 'ag-search') {
            const sEl = document.getElementById('ag-search');
            if (sEl) {
                sEl.focus();
                if (selStart !== null && selEnd !== null && typeof sEl.setSelectionRange === 'function') {
                    try { sEl.setSelectionRange(selStart, selEnd); } catch (_) { }
                }
            }
        }
    };

    window.toggleAgendaAllProspects = function () {
        agendaShowAllProspects = !agendaShowAllProspects;
        renderAgendaView();
    };

    window.resolveAgendaTask = async function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const st = canonicalStage(c.stage, c.classification);
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            next_action: CLOSING_STAGES.has(st) ? 'En espera de respuesta del cliente' : (c.next_action || ''),
            next_action_date: ''
        });
        addActivityEntry(updated, 'Compromiso cumplido', 'Compromiso marcado como cumplido / En espera de respuesta del cliente.');
        try {
            await persistClientRecord(updated);
            showToast(`"${updated.company_name}": compromiso cumplido (en espera del cliente).`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al resolver compromiso: ' + (err.message || err));
        }
    };

    window.rescheduleAgendaTask = async function (clientId, days) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const st = canonicalStage(c.stage, c.classification);
        const nextDt = addDaysIso(days);
        const def = STAGE_DEFAULTS[st];
        const nextAct = CLOSING_STAGES.has(st) && (!c.next_action || isStaleStage1Action(c.next_action)) && def
            ? def.action
            : (c.next_action || (def ? def.action : 'Seguimiento comercial'));
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            next_action: nextAct,
            next_action_date: nextDt
        });
        addActivityEntry(updated, 'Reprogramación', `Seguimiento reprogramado +${days} días (${formatShortDate(nextDt)}): ${nextAct}`);
        try {
            await persistClientRecord(updated);
            showToast(`"${updated.company_name}" reprogramado al ${formatShortDate(nextDt)}.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al reprogramar seguimiento: ' + (err.message || err));
        }
    };

    window.syncStaleClosingActions = async function () {
        const today = todayIso();
        const stale = allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            return CLOSING_STAGES.has(st) && ((c.next_action_date && c.next_action_date < today) || isStaleStage1Action(c.next_action));
        });
        if (!stale.length) {
            showToast('Las acciones de cierre ya están al día.');
            return;
        }
        if (!confirm(`Se actualizarán ${stale.length} oportunidad(es) en cierre (Etapas 2–4) que heredaron acciones o fechas vencidas de prospección con la acción correspondiente a su etapa actual. ¿Continuar?`)) {
            return;
        }
        try {
            for (const c of stale) {
                const st = canonicalStage(c.stage, c.classification);
                const def = getStageDefaultFollowup(st);
                const updated = normalizeClientRecord({
                    ...c,
                    updated_at: new Date().toISOString(),
                    next_action: def.next_action || c.next_action,
                    next_action_date: def.next_action_date || addDaysIso(3)
                });
                addActivityEntry(updated, 'Actualización', `Acción sincronizada a etapa ${STAGE_SHORT[st] || st}: ${updated.next_action}`);
                await persistClientRecord(updated);
            }
            showToast(`${stale.length} cuenta(s) en cierre actualizadas a su etapa actual.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error actualizando acciones heredadas: ' + (err.message || err));
        }
    };

    function renderAgendaView() {
        const container = document.getElementById('pview-agenda');
        if (!container) return;

        const today = todayIso();
        const stageWeight = {
            'Contrato / KYC en Trámite': 4,
            'Propuesta / En Negociación': 3,
            'Visita Técnica / Recorrido': 2,
            'Prospección Inicial': 1
        };

        const activeLeads = allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            return st !== 'Máquina Colocada · Onboarding' && st !== 'Pausado / Descartado';
        });

        const allClosing = activeLeads.filter(c => CLOSING_STAGES.has(canonicalStage(c.stage, c.classification)));
        const allProspects = activeLeads.filter(c => canonicalStage(c.stage, c.classification) === 'Prospección Inicial');
        const closingOverdueAll = allClosing.filter(c => computeClientRisk(c).key === 'atraso');
        const closingActionAll = allClosing.filter(c => computeClientRisk(c).key === 'pronto');
        const staleClosingCount = allClosing.filter(c => (c.next_action_date && c.next_action_date < today) || isStaleStage1Action(c.next_action)).length;

        const reps = [...new Set(activeLeads.map(c => c.sales_rep || 'Equipo Comercial'))];

        const applyAgFilters = (list) => list.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            if (agendaFilters.stage === 'CLOSING_ONLY' && !CLOSING_STAGES.has(st)) return false;
            if (agendaFilters.stage !== 'ALL' && agendaFilters.stage !== 'CLOSING_ONLY' && st !== agendaFilters.stage) return false;
            if (agendaFilters.rep !== 'ALL' && (c.sales_rep || 'Equipo Comercial') !== agendaFilters.rep) return false;
            if (agendaFilters.search) {
                const hay = `${c.company_name} ${c.contact_name} ${c.sales_rep} ${c.next_action}`.toLowerCase();
                if (!hay.includes(agendaFilters.search)) return false;
            }
            return true;
        });

        const closing = applyAgFilters(allClosing).sort((a, b) => {
            const ra = computeClientRisk(a).key === 'atraso' ? 0 : (computeClientRisk(a).key === 'pronto' ? 1 : 2);
            const rb = computeClientRisk(b).key === 'atraso' ? 0 : (computeClientRisk(b).key === 'pronto' ? 1 : 2);
            if (ra !== rb) return ra - rb;
            const wa = stageWeight[canonicalStage(a.stage, a.classification)] || 0;
            const wb = stageWeight[canonicalStage(b.stage, b.classification)] || 0;
            if (wa !== wb) return wb - wa;
            return (a.next_action_date || '9999-12-31').localeCompare(b.next_action_date || '9999-12-31');
        });

        const prospects = applyAgFilters(allProspects).sort((a, b) => {
            const da = a.next_action_date || '9999-12-31';
            const db = b.next_action_date || '9999-12-31';
            return da.localeCompare(db);
        });
        const shownProspects = agendaShowAllProspects ? prospects : prospects.slice(0, 15);

        const showClosingBlock = agendaFilters.stage !== 'Prospección Inicial';
        const showProspectBlock = agendaFilters.stage === 'ALL' || agendaFilters.stage === 'Prospección Inicial';

        const closingRowsHtml = closing.map(c => {
            const st = canonicalStage(c.stage, c.classification);
            const rk = computeClientRisk(c);
            const mach = Math.max(0, parseInt(c.planned_machines, 10) || 0);
            const staleTag = isStaleStage1Action(c.next_action)
                ? `<span class="p-badge p-badge-amber" style="margin-left:5px;" title="Acción heredada de prospección">Heredada E1</span>`
                : '';
            return `
                <tr>
                    <td style="max-width:185px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(c.company_name || 'Sin nombre')}"><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openLeadQuickDrawer('${c.id}')">${escapeHtml(c.company_name || 'Sin nombre')}</strong></td>
                    <td><span class="p-badge p-badge-indigo">${escapeHtml(STAGE_SHORT[st] || st)}</span></td>
                    <td>${mach > 0 ? `<strong>${mach}</strong> máq.` : '—'}</td>
                    <td>${escapeHtml(c.sales_rep)}</td>
                    <td><span class="p-badge ${rk.badge}">${rk.emoji} ${escapeHtml(rk.label)}</span></td>
                    <td style="max-width:230px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(c.next_action || c.next_steps || (STAGE_DEFAULTS[st]?.action) || '')}">${escapeHtml(c.next_action || c.next_steps || (STAGE_DEFAULTS[st]?.action) || 'Definir seguimiento')}${staleTag}</td>
                    <td><strong>${c.next_action_date ? formatShortDate(c.next_action_date) : 'En espera'}</strong></td>
                    <td>
                        <div style="display:flex; gap:4px;">
                            <button type="button" class="p-btn p-btn-xs p-btn-emerald" title="Marcar compromiso cumplido / En espera del cliente" onclick="resolveAgendaTask('${c.id}')">✓ Hecho</button>
                            <button type="button" class="p-btn p-btn-xs" title="Reprogramar +3 días" onclick="rescheduleAgendaTask('${c.id}', 3)">+3d</button>
                            <button type="button" class="p-btn p-btn-xs" title="Reprogramar +7 días" onclick="rescheduleAgendaTask('${c.id}', 7)">+7d</button>
                            <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openQuickTouchModal('${c.id}')">+ Toque</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="openLeadQuickDrawer('${c.id}')">Ficha</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        const prospectRowsHtml = shownProspects.map(c => {
            const rk = computeClientRisk(c);
            return `
                <tr>
                    <td style="max-width:190px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(c.company_name || 'Sin nombre')}"><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openLeadQuickDrawer('${c.id}')">${escapeHtml(c.company_name || 'Sin nombre')}</strong></td>
                    <td>${escapeHtml(c.contact_name || '—')}</td>
                    <td>${escapeHtml(c.sales_rep)}</td>
                    <td><span class="p-badge ${rk.badge}">${rk.emoji} ${escapeHtml(rk.label)}</span></td>
                    <td style="max-width:250px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(c.next_action || c.next_steps || 'Enviar Kit Comercial')}">${escapeHtml(c.next_action || c.next_steps || 'Enviar Kit Comercial')}</td>
                    <td><strong>${c.next_action_date ? formatShortDate(c.next_action_date) : 'Sin fecha'}</strong></td>
                    <td>
                        <div style="display:flex; gap:4px;">
                            <button type="button" class="p-btn p-btn-xs" title="Reprogramar +3 días" onclick="rescheduleAgendaTask('${c.id}', 3)">+3d</button>
                            <button type="button" class="p-btn p-btn-xs" title="Reprogramar +7 días" onclick="rescheduleAgendaTask('${c.id}', 7)">+7d</button>
                            <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openQuickTouchModal('${c.id}')">+ Toque</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="openShareKitMailModal('${c.id}')">Mail</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="openLeadQuickDrawer('${c.id}')">Ficha</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        container.innerHTML = `
            <div class="p-kpi-grid" style="margin-bottom:16px;">
                <div class="p-kpi-card"><div class="p-kpi-label">Oportunidades en Cierre (2–4)</div><div class="p-kpi-val" style="color:var(--p-indigo);">${allClosing.length}</div><div class="p-kpi-sub">Visita Técnica, Negociación y Contrato</div></div>
                <div class="p-kpi-card ${closingOverdueAll.length > 0 ? 'danger-tint' : ''}"><div class="p-kpi-label" style="${closingOverdueAll.length > 0 ? 'color:#dc2626;' : ''}">Vencidos en Cierre (2–4)</div><div class="p-kpi-val" style="${closingOverdueAll.length > 0 ? 'color:#dc2626;' : ''}">${closingOverdueAll.length}</div><div class="p-kpi-sub">Compromisos vencidos reales de cierre</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Para Hoy / Sin Movimiento</div><div class="p-kpi-val" style="color:#d97706;">${closingActionAll.length}</div><div class="p-kpi-sub">Cuentas 2–4 que requieren seguimiento</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Cola de Prospección (Etapa 1)</div><div class="p-kpi-val">${allProspects.length}</div><div class="p-kpi-sub">Separada para no contaminar cierres</div></div>
            </div>

            <div class="p-card" style="margin-bottom:14px; padding:12px 16px;">
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <input id="ag-search" type="text" value="${escapeHtml(agendaFilters.search)}" placeholder="Buscar empresa, contacto, acción..." oninput="onAgendaFilterChange()" style="max-width:260px;">
                    <select id="ag-stage" onchange="onAgendaFilterChange()" style="max-width:210px;">
                        <option value="ALL" ${agendaFilters.stage === 'ALL' ? 'selected' : ''}>Todas (Cierre + Prospección)</option>
                        <option value="CLOSING_ONLY" ${agendaFilters.stage === 'CLOSING_ONLY' ? 'selected' : ''}>Solo Oportunidades en Cierre (2–4)</option>
                        <option value="Contrato / KYC en Trámite" ${agendaFilters.stage === 'Contrato / KYC en Trámite' ? 'selected' : ''}>4- Contrato / KYC</option>
                        <option value="Propuesta / En Negociación" ${agendaFilters.stage === 'Propuesta / En Negociación' ? 'selected' : ''}>3- Negociación</option>
                        <option value="Visita Técnica / Recorrido" ${agendaFilters.stage === 'Visita Técnica / Recorrido' ? 'selected' : ''}>2- Visita Técnica</option>
                        <option value="Prospección Inicial" ${agendaFilters.stage === 'Prospección Inicial' ? 'selected' : ''}>1- Prospección</option>
                    </select>
                    <select id="ag-rep" onchange="onAgendaFilterChange()" style="max-width:170px;">
                        <option value="ALL">Todos ejecutivos</option>
                        ${reps.map(r => `<option value="${escapeHtml(r)}" ${agendaFilters.rep === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                    </select>
                </div>
            </div>

            ${showClosingBlock ? `
                <div class="p-card" style="margin-bottom:16px;">
                    <div class="p-section-head">
                        <div>
                            <span class="p-section-title">🎯 Oportunidades en Cierre (Etapas 2, 3 y 4) <span class="p-badge p-badge-indigo">${closing.length}</span></span>
                            <div class="p-section-sub">Foco directivo: destrabar visitas, propuestas y contratos. Al mover de etapa o dar "✓ Hecho", no quedan tareas viejas vencidas.</div>
                        </div>
                        ${staleClosingCount > 0 ? `<button type="button" class="p-btn p-btn-xs" style="background:rgba(245,158,11,0.14); border-color:rgba(245,158,11,0.45); color:#b45309; font-weight:700;" onclick="syncStaleClosingActions()">↻ Actualizar acciones heredadas (${staleClosingCount})</button>` : ''}
                    </div>
                    ${closing.length === 0 ? `<div style="font-size:0.82rem; color:var(--p-muted);">No hay oportunidades en cierre con los filtros actuales.</div>` : `
                        <div class="p-table-wrap">
                            <table class="p-table">
                                <thead>
                                    <tr>
                                        <th>Empresa</th>
                                        <th>Etapa</th>
                                        <th>Máq.</th>
                                        <th>Ejecutivo</th>
                                        <th>Estatus</th>
                                        <th>Siguiente Acción</th>
                                        <th>Fecha Compromiso</th>
                                        <th>Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>${closingRowsHtml}</tbody>
                            </table>
                        </div>
                    `}
                </div>
            ` : ''}

            ${showProspectBlock ? `
                <div class="p-card">
                    <div class="p-section-head">
                        <div>
                            <span class="p-section-title">📨 Cola de Prospección (1- Prospección) <span class="p-badge p-badge-slate">${prospects.length}</span></span>
                            <div class="p-section-sub">Seguimiento comercial inicial (envío de Kit, llamadas RH). Separado para no saturar tus alertas de cierre.</div>
                        </div>
                        ${prospects.length > 15 ? `<button type="button" class="p-btn p-btn-xs" onclick="toggleAgendaAllProspects()">${agendaShowAllProspects ? 'Mostrar primeros 15' : `Ver todos (${prospects.length})`}</button>` : ''}
                    </div>
                    ${prospects.length === 0 ? `<div style="font-size:0.82rem; color:var(--p-muted);">Sin prospectos pendientes con los filtros actuales.</div>` : `
                        <div class="p-table-wrap" style="max-height:420px;">
                            <table class="p-table">
                                <thead>
                                    <tr>
                                        <th>Empresa</th>
                                        <th>Contacto</th>
                                        <th>Ejecutivo</th>
                                        <th>Estatus</th>
                                        <th>Siguiente Acción</th>
                                        <th>Fecha Compromiso</th>
                                        <th>Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>${prospectRowsHtml}</tbody>
                            </table>
                        </div>
                    `}
                </div>
            ` : ''}
        `;
    }

    function renderValidationInbox() {
        const container = document.getElementById('pview-validar');
        if (!container) return;

        const items = allB2bClients
            .map(c => ({ client: c, reasons: computeValidationReasons(c) }))
            .filter(x => x.reasons.length > 0);

        const isAdmin = currentUserRole !== 'Vendedor';

        container.innerHTML = `
            <div class="p-card" style="margin-bottom:16px;">
                <div class="p-section-head">
                    <div>
                        <span class="p-section-title"><i data-lucide="shield-check" style="width:15px;height:15px;color:var(--p-indigo);"></i> Bandeja Directivo "Por Validar"</span>
                        <div class="p-section-sub">Supervisa excepciones de plantilla (&lt;150 empleados), fichas llenadas por el cliente desde su liga y colocaciones sin contrato firmado.</div>
                    </div>
                    <span class="p-badge ${items.length > 0 ? 'p-badge-amber' : 'p-badge-emerald'}">${items.length} por validar</span>
                </div>

                ${items.length === 0 ? `
                    <div style="text-align:center; padding:36px 20px; color:var(--p-muted);">
                        <strong style="color:var(--p-emerald); display:block; font-size:1rem; margin-bottom:4px;">Todo validado al 100%</strong>
                        No hay excepciones ICP, fichas sin revisar ni máquinas sin contrato pendiente.
                    </div>
                ` : `
                    <div class="p-table-wrap">
                        <table class="p-table">
                            <thead>
                                <tr>
                                    <th>Empresa</th>
                                    <th>Plantilla</th>
                                    <th>Etapa</th>
                                    <th>Motivo de Validación</th>
                                    <th>Ejecutivo</th>
                                    <th>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${items.map(({ client: c, reasons }) => `
                                    <tr>
                                        <td><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openAccountDossier('${c.id}')">${escapeHtml(c.company_name || 'Sin nombre')}</strong></td>
                                        <td><strong>${c.headcount || 0}</strong> emp.</td>
                                        <td>${escapeHtml(STAGE_SHORT[canonicalStage(c.stage, c.classification)] || c.stage)}</td>
                                        <td>${reasons.map(r => `<span class="p-badge p-badge-amber" style="margin-right:4px;">${escapeHtml(r)}</span>`).join('')}</td>
                                        <td>${escapeHtml(c.sales_rep)}</td>
                                        <td>
                                            <div style="display:flex;gap:6px;">
                                                ${isAdmin ? `<button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="approveClientValidation('${c.id}')">Dar Vo.Bo.</button>` : `<span class="p-badge p-badge-slate">Solo Dirección</span>`}
                                                <button type="button" class="p-btn p-btn-xs" onclick="openAccountDossier('${c.id}', 'legal')">Ver Expediente</button>
                                            </div>
                                        </td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                `}
            </div>
        `;
    }

    window.approveClientValidation = async function (clientId) {
        if (currentUserRole === 'Vendedor') return;
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            icp_approved: true,
            icp_approved_by: (currentAdmin && currentAdmin.username) || 'Dirección',
            icp_approved_at: new Date().toISOString(),
            submission_reviewed: true
        });
        addActivityEntry(updated, 'Validación', `Vo.Bo. Directivo otorgado por ${updated.icp_approved_by} (ICP ${updated.headcount || 0} emp. / revisión de ficha).`);
        try {
            await persistClientRecord(updated);
            showToast(`Vo.Bo. guardado para "${updated.company_name}".`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al guardar Vo.Bo.: ' + (err.message || err));
        }
    };

    // ------------------------------------------------------------------
    // 4. BLOQUE 2 — EMBUDO KANBAN / TABLA + IMPORTADOR + EXPEDIENTE 4 TABS
    // ------------------------------------------------------------------
    window.setPipelineMode = function (mode) {
        pipelineMode = mode;
        renderPipelineView();
        if (window.lucide) lucide.createIcons();
    };

    window.onPipelineFilterChange = function () {
        pipelineFilters.stage = document.getElementById('pf-stage')?.value || 'ALL';
        pipelineFilters.risk = document.getElementById('pf-risk')?.value || 'ALL';
        pipelineFilters.rep = document.getElementById('pf-rep')?.value || 'ALL';
        pipelineFilters.search = (document.getElementById('pf-search')?.value || '').trim().toLowerCase();
        renderPipelineView();
    };

    function getFilteredPipelineClients() {
        return allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            if (st === 'Máquina Colocada · Onboarding' || st === 'Pausado / Descartado') {
                if (pipelineFilters.stage !== st) return false;
            }
            const rk = computeClientRisk(c).key;
            if (pipelineFilters.stage !== 'ALL' && st !== pipelineFilters.stage) return false;
            if (pipelineFilters.risk !== 'ALL' && rk !== pipelineFilters.risk) return false;
            if (pipelineFilters.rep !== 'ALL' && getSellerDisplayName(c.sales_rep) !== pipelineFilters.rep) return false;
            if (pipelineFilters.search) {
                const hay = `${c.company_name} ${c.legal_name} ${c.municipality} ${c.contact_name} ${c.contact_email} ${c.sales_rep} ${c.sector || ''}`.toLowerCase();
                if (!hay.includes(pipelineFilters.search)) return false;
            }
            return true;
        });
    }

    function renderPipelineView() {
        const container = document.getElementById('pview-embudo');
        if (!container) return;

        const reps = [...new Set(allB2bClients.map(c => getSellerDisplayName(c.sales_rep)))];
        const filtered = getFilteredPipelineClients();
        const placedTotal = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding').length;

        const toolbar = `
            <div class="p-card" style="margin-bottom:14px; padding:14px 16px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                    <div style="display:flex; gap:8px; flex-wrap:wrap; flex:1; min-width:280px;">
                        <input id="pf-search" type="text" value="${escapeHtml(pipelineFilters.search)}" placeholder="Buscar empresa, municipio, contacto..." oninput="onPipelineFilterChange()" style="max-width:220px;">
                        <select id="pf-stage" onchange="onPipelineFilterChange()" style="max-width:190px;">
                            <option value="ALL">Todas las etapas (1–4)</option>
                            ${KANBAN_STAGES.map(s => `<option value="${escapeHtml(s)}" ${pipelineFilters.stage === s ? 'selected' : ''}>${escapeHtml(STAGE_SHORT[s] || s)}</option>`).join('')}
                            <option value="Pausado / Descartado" ${pipelineFilters.stage === 'Pausado / Descartado' ? 'selected' : ''}>6- Pausado / Descartado</option>
                        </select>
                        <select id="pf-risk" onchange="onPipelineFilterChange()" style="max-width:155px;">
                            <option value="ALL">Todos los semáforos</option>
                            <option value="atraso" ${pipelineFilters.risk === 'atraso' ? 'selected' : ''}>🔥 Atraso Crítico</option>
                            <option value="pronto" ${pipelineFilters.risk === 'pronto' ? 'selected' : ''}>🟡 Próximo / <=48h</option>
                            <option value="entiempo" ${pipelineFilters.risk === 'entiempo' ? 'selected' : ''}>🟢 En Tiempo</option>
                            <option value="detenido" ${pipelineFilters.risk === 'detenido' ? 'selected' : ''}>⛔ Detenido</option>
                        </select>
                        <select id="pf-rep" onchange="onPipelineFilterChange()" style="max-width:170px;">
                            <option value="ALL">Todos los ejecutivos</option>
                            ${reps.map(r => `<option value="${escapeHtml(r)}" ${pipelineFilters.rep === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                        </select>
                    </div>
                    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        <div style="display:inline-flex; border:1px solid var(--p-border); border-radius:9px; overflow:hidden;">
                            <button type="button" class="p-btn p-btn-xs ${pipelineMode === 'kanban' ? 'p-btn-primary' : ''}" style="border:none;border-radius:0;" onclick="setPipelineMode('kanban')">Kanban</button>
                            <button type="button" class="p-btn p-btn-xs ${pipelineMode === 'table' ? 'p-btn-primary' : ''}" style="border:none;border-radius:0;" onclick="setPipelineMode('table')">Tabla</button>
                        </div>
                        <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="switchPulsoView('cartera')" title="Ver clientes ya instalados en operación">✓ Cartera Activa (${placedTotal})</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="openProspectImporterModal()">
                            <i data-lucide="upload" style="width:13px;height:13px;"></i> Importar Base
                        </button>
                        <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="createNewPulsoLead('Lead por Contratar')">
                            + Nuevo Lead
                        </button>
                    </div>
                </div>
            </div>
        `;

        if (pipelineMode === 'kanban') {
            const colsHtml = KANBAN_STAGES.map((stName, idx) => {
                const colItems = filtered.filter(c => canonicalStage(c.stage, c.classification) === stName);
                const cardsHtml = colItems.length ? colItems.map(c => {
                    const rk = computeClientRisk(c);
                    const hc = c.headcount || 0;
                    const icpWarn = hc > 0 && hc < 150 && !c.icp_approved;
                    const prevSt = idx > 0 ? KANBAN_STAGES[idx - 1] : null;
                    const nextSt = idx < KANBAN_STAGES.length - 1 ? KANBAN_STAGES[idx + 1] : null;
                    const isContractStage = stName === 'Contrato / KYC en Trámite';
                    const showMachCtrl = idx >= 2;
                    const machCount = Math.max(0, parseInt(c.planned_machines, 10) || 0);
                    const linkedAssets = getClientAssignedAssets(c);
                    const kycCount = getClientVaultCount(c);
                    const signedOk = hasSignedContract(c);

                    const contractStatusHtml = isContractStage ? `
                        <div class="p-kanban-contract-pill" onclick="event.stopPropagation(); openContractClosureModal('${c.id}');" style="cursor:pointer;">
                            <span>KYC ${kycCount}/4</span>
                            <span>${c.contract_vobo_approved ? '✓ VoBo' : '⏳ VoBo'}</span>
                            <span>${c.contract_generated_at ? '✓ PDF' : '○ PDF'}</span>
                            <span>${signedOk ? '✓ Firmado' : '○ Firma'}</span>
                            <span>${linkedAssets.length > 0 ? `✓ ${linkedAssets.length} Máq` : '○ Máq'}</span>
                        </div>
                    ` : '';

                    return `
                        <div class="p-kanban-card" draggable="true" title="Clic para abrir ficha del cliente · Arrastra con ⠿ para cambiar de etapa" ondragstart="onKanbanDragStart(event,'${c.id}')" ondragend="onKanbanDragEnd(event)" onclick="openLeadQuickDrawer('${c.id}')">
                            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; margin-bottom:4px;">
                                <div style="display:flex; align-items:flex-start; gap:3px; min-width:0;">
                                    <span class="p-kanban-grip" title="Arrastrar" onclick="event.stopPropagation();">⠿</span>
                                    <div class="p-kanban-card-title">${escapeHtml(c.company_name || 'Sin nombre')}</div>
                                </div>
                                <span class="p-badge ${rk.badge}" title="${escapeHtml(rk.label)}">${rk.emoji}</span>
                            </div>
                            <div class="p-kanban-meta" title="${escapeHtml(`${c.municipality || 'Sin municipio'} · ${hc > 0 ? hc + ' emp.' : 'Plantilla s/d'} · ${getSellerDisplayName(c.sales_rep)}`)}">
                                ${escapeHtml(c.municipality || 'Sin municipio')} · <strong>${hc > 0 ? hc + ' emp.' : 's/d'}</strong> · ${escapeHtml(getSellerDisplayName(c.sales_rep))}
                                ${icpWarn ? '<span class="p-badge p-badge-amber" style="margin-left:3px;">ICP&lt;150</span>' : ''}
                            </div>
                            <div class="p-kanban-contact-strip">
                                <div class="p-kanban-contact-row">👤 <strong>${escapeHtml(c.contact_name || 'Contacto pendiente')}</strong>${c.contact_role ? ` · ${escapeHtml(c.contact_role)}` : ''}</div>
                                <div class="p-kanban-contact-row">📞 ${escapeHtml(c.contact_phone || 'Sin teléfono')}</div>
                                <div class="p-kanban-contact-row">✉️ ${escapeHtml(c.contact_email || 'Sin correo')}</div>
                            </div>
                            ${contractStatusHtml}
                            ${showMachCtrl ? `
                                <div class="p-kanban-mach-row ${machCount === 0 ? 'pending' : ''}" draggable="false" ondragstart="event.stopPropagation(); event.preventDefault();" onmousedown="event.stopPropagation();" onclick="event.stopPropagation();">
                                    <span style="font-weight:700; color:var(--p-text-secondary); white-space:nowrap;">Máq.</span>
                                    <div class="p-kanban-mach-ctrl">
                                        <button type="button" class="p-kanban-mach-btn" title="Restar 1" onclick="updatePlannedMachines('${c.id}', ${Math.max(0, machCount - 1)})">−</button>
                                        <input type="number" min="0" max="99" class="p-kanban-mach-input" value="${machCount}" onchange="updatePlannedMachines('${c.id}', this.value)" title="Cantidad de máquinas acordadas">
                                        <button type="button" class="p-kanban-mach-btn" title="Sumar 1" onclick="updatePlannedMachines('${c.id}', ${machCount + 1})">+</button>
                                    </div>
                                </div>
                            ` : ''}
                            <div class="p-kanban-next" title="${escapeHtml(c.next_action || c.next_steps || 'Definir acción')}">
                                <strong>Próx.:</strong> ${escapeHtml((c.next_action || c.next_steps || 'Definir acción').slice(0, 56))}
                                ${c.next_action_date ? `<span style="color:var(--p-indigo);font-weight:700;"> (${formatShortDate(c.next_action_date)})</span>` : ''}
                            </div>
                            ${isContractStage ? `<button type="button" class="p-btn p-btn-xs p-btn-emerald" style="width:100%; margin-bottom:5px; font-weight:700;" title="Abrir Centro de Contrato, KYC, Asignación de Máquina y Activación" onclick="event.stopPropagation(); openContractClosureModal('${c.id}')">📄 Contrato / Activar →</button>` : ''}
                            <div class="p-kanban-foot" onclick="event.stopPropagation();">
                                <div style="display:flex; gap:2px; flex:1; justify-content:space-between; min-width:0;">
                                    ${prevSt ? `<button type="button" class="p-btn p-btn-xs" title="Regresar a ${escapeHtml(STAGE_SHORT[prevSt])}" onclick="moveLeadStage('${c.id}','${escapeHtml(prevSt)}')">←</button>` : ''}
                                    <button type="button" class="p-btn p-btn-xs" title="Ver/Editar Ficha" onclick="openLeadQuickDrawer('${c.id}')">Ficha</button>
                                    <button type="button" class="p-btn p-btn-xs" title="Registrar toque" onclick="openQuickTouchModal('${c.id}')">Toque</button>
                                    <button type="button" class="p-btn p-btn-xs" title="Kit por Mail" onclick="openShareKitMailModal('${c.id}')">Mail</button>
                                    ${(!isContractStage && nextSt) ? `<button type="button" class="p-btn p-btn-xs p-btn-primary" title="Avanzar a ${escapeHtml(STAGE_SHORT[nextSt])}" onclick="moveLeadStage('${c.id}','${escapeHtml(nextSt)}')">→</button>` : ''}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('') : `<div style="text-align:center; padding:26px 8px; font-size:0.76rem; color:var(--p-muted); border:1px dashed var(--p-border); border-radius:10px;">Suelta aquí o sin cuentas</div>`;

                const totalMach = colItems.reduce((sum, x) => sum + (parseInt(x.planned_machines, 10) || 0), 0);
                const colBadgeText = (idx >= 2 || totalMach > 0) ? `${colItems.length} · ${totalMach} máq.` : `${colItems.length}`;
                return `
                    <div class="p-kanban-col" ondragover="onKanbanDragOver(event)" ondragleave="onKanbanDragLeave(event)" ondrop="onKanbanDrop(event,'${escapeHtml(stName)}')">
                        <div class="p-kanban-col-head">
                            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(STAGE_SHORT[stName] || stName)}</span>
                            <span class="p-badge p-badge-slate" style="flex-shrink:0;">${colBadgeText}</span>
                        </div>
                        <div class="p-kanban-col-body">${cardsHtml}</div>
                        ${colItems.length > 5 ? `<div class="p-kanban-col-foot">Desliza ↓ · ${colItems.length} leads</div>` : ''}
                    </div>
                `;
            }).join('');

            container.innerHTML = `${toolbar}<div class="p-kanban">${colsHtml}</div>`;
        } else {
            // Single-line Executive Table
            const rowsHtml = filtered.length ? filtered.map(c => {
                const st = canonicalStage(c.stage, c.classification);
                const rk = computeClientRisk(c);
                const kyc = getClientVaultCount(c);
                const canDelete = currentUserRole === 'Administrador';
                return `
                    <tr>
                        <td><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openAccountDossier('${c.id}')">${escapeHtml(c.company_name || 'Sin nombre')}</strong></td>
                        <td><span class="p-badge p-badge-slate">${escapeHtml(STAGE_SHORT[st] || st)}</span></td>
                        <td>${escapeHtml(c.municipality || '—')}</td>
                        <td>${c.headcount || 0} emp.</td>
                        <td><span class="p-badge ${c.planned_machines > 0 ? 'p-badge-indigo' : 'p-badge-slate'}">${c.planned_machines || 0} máq.</span></td>
                        <td>${escapeHtml(c.contact_name || '—')}</td>
                        <td>${escapeHtml(c.contact_phone || '—')}</td>
                        <td>${escapeHtml(c.sales_rep)}</td>
                        <td><span class="p-badge ${rk.badge}">${rk.emoji} ${escapeHtml(rk.label)}</span></td>
                        <td>${formatShortDate(c.next_action_date)}</td>
                        <td><strong>${c.completion_pct}%</strong> · KYC ${kyc}/4</td>
                        <td>
                            <div style="display:flex; gap:5px;">
                                <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openAccountDossier('${c.id}')">Expediente</button>
                                <button type="button" class="p-btn p-btn-xs" onclick="openShareClientModal('${c.id}')">Liga</button>
                                <button type="button" class="p-btn p-btn-xs" onclick="openShareKitMailModal('${c.id}')">Mail</button>
                                ${canDelete ? `<button type="button" class="p-btn p-btn-xs p-btn-danger" onclick="deleteClientRecord('${c.id}')">×</button>` : ''}
                            </div>
                        </td>
                    </tr>
                `;
            }).join('') : `<tr><td colspan="12" style="text-align:center; padding:28px; color:var(--p-muted);">No hay cuentas que coincidan con los filtros.</td></tr>`;

            container.innerHTML = `
                ${toolbar}
                <div class="p-table-wrap">
                    <table class="p-table">
                        <thead>
                            <tr>
                                <th>Empresa</th>
                                <th>Etapa</th>
                                <th>Municipio</th>
                                <th>Plantilla</th>
                                <th>Máq.</th>
                                <th>Contacto</th>
                                <th>Teléfono</th>
                                <th>Ejecutivo</th>
                                <th>Semáforo</th>
                                <th>Compromiso</th>
                                <th>Avance / KYC</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            `;
        }
    }

    window._draggedKanbanId = null;

    window.onKanbanDragStart = function (e, clientId) {
        window._draggedKanbanId = clientId;
        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', clientId);
        }
        const card = e.currentTarget;
        if (card) setTimeout(() => card.classList.add('dragging'), 0);
    };

    window.onKanbanDragEnd = function (e) {
        if (e.currentTarget) e.currentTarget.classList.remove('dragging');
        document.querySelectorAll('.p-kanban-col.drag-over').forEach(col => col.classList.remove('drag-over'));
        window._draggedKanbanId = null;
    };

    window.onKanbanDragOver = function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const col = e.currentTarget;
        if (col && !col.classList.contains('drag-over')) col.classList.add('drag-over');
    };

    window.onKanbanDragLeave = function (e) {
        const col = e.currentTarget;
        if (col && (!e.relatedTarget || !col.contains(e.relatedTarget))) {
            col.classList.remove('drag-over');
        }
    };

    window.onKanbanDrop = async function (e, targetStage) {
        e.preventDefault();
        const col = e.currentTarget;
        if (col) col.classList.remove('drag-over');
        const clientId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || window._draggedKanbanId;
        window._draggedKanbanId = null;
        if (!clientId) return;
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const prevStage = canonicalStage(c.stage, c.classification);
        if (prevStage === targetStage) return;
        await window.moveLeadStage(clientId, targetStage);
    };

    window.updatePlannedMachines = async function (clientId, rawVal) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const nextVal = Math.max(0, Math.min(99, parseInt(rawVal, 10) || 0));
        if ((c.planned_machines || 0) === nextVal) return;
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            planned_machines: nextVal
        });
        addActivityEntry(updated, 'Negociación', `Cantidad de máquinas a contratar actualizada a ${nextVal}.`);
        try {
            await persistClientRecord(updated);
            showToast(`"${updated.company_name}": ${nextVal} máquina(s) a contratar.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al guardar cantidad de máquinas: ' + (err.message || err));
        }
    };

    window.moveLeadStage = async function (clientId, newStage) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const prevStage = canonicalStage(c.stage, c.classification);
        if (prevStage === newStage) return;
        const isPlaced = newStage === 'Máquina Colocada · Onboarding';

        if (isPlaced && !canMoveToPlaced(c)) {
            if (currentUserRole !== 'Administrador') {
                alert('Candado obligatorio: para pasar a Cartera Activa / Colocada debes generar el contrato, cargar el Contrato Firmado y asignar al menos 1 máquina disponible en el Centro de Cierre.');
            } else {
                showToast('Completa el Centro de Cierre o autoriza una Excepción de Administrador para pasar a Cartera Activa.');
            }
            window.openContractClosureModal(c.id);
            return;
        }

        const isPaused = newStage === 'Pausado / Descartado';
        const stageFollowup = getStageDefaultFollowup(newStage);
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            stage: newStage,
            classification: isPlaced ? 'Cliente Contratado' : 'Lead por Contratar',
            machine_status: isPlaced ? 'Colocada en sitio · Por coordinar arranque' : 'En prospección / Sin máquina aún',
            next_action: (isPlaced || isPaused) ? '' : stageFollowup.next_action,
            next_action_date: (isPlaced || isPaused) ? '' : stageFollowup.next_action_date
        });
        addActivityEntry(updated, 'Etapa', `Movimiento de etapa de "${STAGE_SHORT[prevStage] || prevStage}" a "${STAGE_SHORT[newStage] || newStage}".`);
        try {
            await persistClientRecord(updated);
            showToast(`"${updated.company_name}" movido a ${STAGE_SHORT[newStage] || newStage}.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al cambiar etapa: ' + (err.message || err));
        }
    };

    window.createNewPulsoLead = function (defaultClass) {
        window.openNewClientModal(defaultClass);
    };

    // ------------------------------------------------------------------
    // 4B. FICHA RÁPIDA DRAWER (CUALQUIER FASE) & ALTA DE CLIENTES EXPORTABLE
    // ------------------------------------------------------------------
    let activeDrawerClientId = null;

    window.openLeadQuickDrawer = function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        activeDrawerClientId = clientId;
        const st = canonicalStage(c.stage, c.classification);
        const rk = computeClientRisk(c);
        const linkedAssets = getClientAssignedAssets(c);
        const isPlaced = st === 'Máquina Colocada · Onboarding';
        const logs = Array.isArray(c.activity_log) ? c.activity_log.slice(0, 5) : [];

        const waDigits = (c.contact_phone || '').replace(/\D/g, '');
        const waHref = waDigits ? `https://wa.me/${waDigits.length === 10 ? '52' + waDigits : waDigits}` : '';

        const assetBox = isPlaced
            ? (linkedAssets.length > 0
                ? `<div class="p-asset-pill-ok"><span>✓ Activo(s) colocado(s): ${escapeHtml(linkedAssets.map(a => a.id).join(', '))}</span><button type="button" class="p-btn p-btn-xs" onclick="closeLeadQuickDrawer(); switchPulsoView('activos');">Ver en Activos</button></div>`
                : `<div class="p-asset-pill-missing"><span>⚠ En Colocada / Activo · Pendiente asignar activo</span><button type="button" class="p-btn p-btn-xs p-btn-danger" onclick="closeLeadQuickDrawer(); openAssignAssetForClient('${c.id}');">Asignar Máquina</button></div>`)
            : (linkedAssets.length > 0
                ? `<div class="p-asset-pill-ok"><span>Activo asignado: ${escapeHtml(linkedAssets.map(a => a.id).join(', '))}</span></div>`
                : `<div style="font-size:0.76rem; color:var(--p-muted); margin-bottom:8px;">Sin activo asignado aún · <a href="#" onclick="event.preventDefault(); closeLeadQuickDrawer(); openAssignAssetForClient('${c.id}');" style="color:var(--p-indigo);font-weight:700;">Asignar máquina</a></div>`);

        document.getElementById('lead-drawer-body-wrap').innerHTML = `
            <div class="p-drawer-head">
                <div style="min-width:0;">
                    <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
                        <span class="p-badge p-badge-indigo">${escapeHtml(STAGE_SHORT[st] || st)}</span>
                        <span class="p-badge ${rk.badge}">${rk.emoji} ${escapeHtml(rk.label)}</span>
                    </div>
                    <h3 style="font-size:1.18rem; font-weight:800; color:var(--p-text); margin:0;">${escapeHtml(c.company_name || 'Sin nombre')}</h3>
                    <div style="font-size:0.75rem; color:var(--p-muted);">${escapeHtml(c.legal_name || 'Razón social pendiente')} · ${c.headcount || 0} colab. · Avance ${c.completion_pct}%</div>
                </div>
                <button type="button" class="p-btn p-btn-xs" onclick="closeLeadQuickDrawer()">✕</button>
            </div>

            <form id="lead-drawer-form" onsubmit="saveLeadQuickDrawer(event)" style="display:flex; flex-direction:column; flex:1; min-height:0;">
                <div class="p-drawer-body">
                    ${assetBox}
                    <div class="grid-2" style="gap:10px; margin-bottom:10px;">
                        <div><label class="field-label">Empresa *</label><input id="drw-company-name" type="text" required value="${escapeHtml(c.company_name)}"></div>
                        <div>
                            <label class="field-label">Etapa Comercial</label>
                            <select id="drw-stage">
                                ${PIPELINE_STAGES.map(s => `<option value="${escapeHtml(s)}" ${st === s ? 'selected' : ''}>${escapeHtml(STAGE_SHORT[s] || s)}</option>`).join('')}
                                <option value="Pausado / Descartado" ${st === 'Pausado / Descartado' ? 'selected' : ''}>6- Pausado / Descartado</option>
                            </select>
                        </div>
                    </div>

                    <div class="grid-3" style="gap:10px; margin-bottom:10px;">
                        <div><label class="field-label">Plantilla</label><input id="drw-headcount" type="number" min="0" value="${c.headcount || 0}"></div>
                        <div><label class="field-label">Máq. a Contratar</label><input id="drw-planned-machines" type="number" min="0" max="99" value="${c.planned_machines || 0}"></div>
                        <div><label class="field-label">Ejecutivo</label><select id="drw-sales-rep">${buildSalesRepOptionsHtml(c.sales_rep)}</select></div>
                    </div>

                    <div style="border-top:1px solid var(--p-border); padding-top:10px; margin:10px 0;">
                        <div style="font-size:0.72rem; font-weight:800; color:var(--p-indigo); text-transform:uppercase; margin-bottom:8px;">Datos de Contacto del Cliente</div>
                        <div class="grid-2" style="gap:10px; margin-bottom:8px;">
                            <div><label class="field-label">Nombre Contacto</label><input id="drw-contact-name" type="text" value="${escapeHtml(c.contact_name)}"></div>
                            <div><label class="field-label">Puesto / Área</label><input id="drw-contact-role" type="text" value="${escapeHtml(c.contact_role)}"></div>
                        </div>
                        <div class="grid-2" style="gap:10px; margin-bottom:8px;">
                            <div>
                                <label class="field-label">Teléfono / WhatsApp ${waHref ? `<a href="${waHref}" target="_blank" style="color:var(--p-emerald);margin-left:6px;">Abrir WA</a>` : ''} <a href="#" onclick="event.preventDefault(); sendKycRequestWhatsApp('${c.id}')" style="color:var(--p-indigo);margin-left:6px;font-weight:700;" title="Enviar mensaje prediseñado solicitando documentación">· Pedir Docs</a></label>
                                <input id="drw-contact-phone" type="text" value="${escapeHtml(c.contact_phone)}">
                            </div>
                            <div>
                                <label class="field-label">Correo Electrónico</label>
                                <input id="drw-contact-email" type="email" value="${escapeHtml(c.contact_email)}">
                            </div>
                        </div>
                    </div>

                    <div class="grid-2" style="gap:10px; margin-bottom:8px;">
                        <div><label class="field-label">Municipio / Parque</label><input id="drw-municipality" type="text" value="${escapeHtml(c.municipality)}"></div>
                        <div><label class="field-label">Área / Punto</label><input id="drw-spot-area" type="text" value="${escapeHtml(c.spot_area)}"></div>
                    </div>
                    <div style="margin-bottom:10px;">
                        <label class="field-label">Dirección Completa</label>
                        <input id="drw-address" type="text" value="${escapeHtml(c.address)}">
                    </div>

                    <div class="grid-2" style="gap:10px; margin-bottom:10px;">
                        <div><label class="field-label">Siguiente Acción</label><input id="drw-next-action" type="text" value="${escapeHtml(c.next_action || c.next_steps)}"></div>
                        <div><label class="field-label">Fecha Compromiso</label><input id="drw-next-action-date" type="date" value="${escapeHtml(c.next_action_date || '')}"></div>
                    </div>
                    <div style="margin-bottom:12px;">
                        <label class="field-label">Notas y Acuerdos</label>
                        <textarea id="drw-handoff-notes" style="min-height:62px;">${escapeHtml(c.handoff_notes)}</textarea>
                    </div>

                    <div style="border-top:1px solid var(--p-border); padding-top:10px;">
                        <div style="font-size:0.72rem; font-weight:800; color:var(--p-muted); text-transform:uppercase; margin-bottom:8px;">Últimos Toques (${logs.length})</div>
                        ${logs.length ? logs.map(l => `
                            <div class="p-timeline-item">
                                <div style="display:flex;justify-content:space-between;font-size:0.72rem;"><strong>${escapeHtml(l.type)}</strong><span style="color:var(--p-muted);">${formatShortDate(l.ts)}</span></div>
                                <div style="font-size:0.77rem;color:var(--p-text-secondary);">${escapeHtml(l.note)}</div>
                            </div>
                        `).join('') : `<div style="font-size:0.78rem; color:var(--p-muted);">Sin toques registrados aún.</div>`}
                    </div>
                </div>

                <div class="p-drawer-footer">
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="sendKycRequestWhatsApp('${c.id}')" title="Enviar solicitud de documentación por WhatsApp">WA Docs</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="copyKycRequestWhatsApp('${c.id}')" title="Copiar mensaje de solicitud de documentación">Copiar WA</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="openShareKitMailModal('${c.id}')">Kit Mail</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="openShareClientModal('${c.id}')">Liga</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="closeLeadQuickDrawer(); openAccountDossier('${c.id}')">Expediente 4 Tabs</button>
                    </div>
                    <button type="submit" class="p-btn p-btn-primary">Guardar Cambios</button>
                </div>
            </form>
        `;

        document.getElementById('modal-lead-drawer').classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    };

    window.closeLeadQuickDrawer = function () {
        document.getElementById('modal-lead-drawer').classList.add('hidden');
        activeDrawerClientId = null;
    };

    window.saveLeadQuickDrawer = async function (e) {
        e.preventDefault();
        const c = allB2bClients.find(x => x.id === activeDrawerClientId);
        if (!c) return;
        const g = (id) => (document.getElementById(id)?.value || '').trim();
        const prevStage = canonicalStage(c.stage, c.classification);
        const newStage = g('drw-stage');
        const stageChanged = newStage !== prevStage;
        const isPlaced = newStage === 'Máquina Colocada · Onboarding';
        if (stageChanged && isPlaced && !canMoveToPlaced(c)) {
            if (currentUserRole !== 'Administrador') {
                alert('Candado obligatorio: para pasar a Cartera Activa / Colocada requiere Contrato Firmado y máquina asignada en el Centro de Cierre.');
            } else {
                showToast('Completa el Centro de Cierre o autoriza una Excepción de Administrador para pasar a Cartera Activa.');
            }
            window.closeLeadQuickDrawer();
            window.openContractClosureModal(c.id);
            return;
        }
        const isPaused = newStage === 'Pausado / Descartado';
        let nextAct = g('drw-next-action');
        let nextDt = g('drw-next-action-date');
        if (stageChanged) {
            const oldAct = (c.next_action || c.next_steps || '').trim();
            const oldDt = (c.next_action_date || '').trim();
            const def = getStageDefaultFollowup(newStage);
            if (isPlaced || isPaused) {
                if (nextAct === oldAct) nextAct = '';
                if (nextDt === oldDt) nextDt = '';
            } else {
                if (nextAct === oldAct || isStaleStage1Action(nextAct)) nextAct = def.next_action;
                if (nextDt === oldDt || !nextDt || nextDt < todayIso()) nextDt = def.next_action_date;
            }
        }
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            company_name: g('drw-company-name'),
            stage: newStage,
            classification: isPlaced ? 'Cliente Contratado' : 'Lead por Contratar',
            headcount: parseInt(g('drw-headcount'), 10) || 0,
            planned_machines: Math.max(0, parseInt(g('drw-planned-machines'), 10) || 0),
            sales_rep: g('drw-sales-rep'),
            contact_name: g('drw-contact-name'),
            contact_role: g('drw-contact-role'),
            contact_phone: g('drw-contact-phone'),
            contact_email: g('drw-contact-email'),
            municipality: g('drw-municipality'),
            spot_area: g('drw-spot-area'),
            address: g('drw-address'),
            next_action: nextAct,
            next_action_date: nextDt,
            handoff_notes: g('drw-handoff-notes')
        });
        addActivityEntry(updated, 'Edición', 'Ficha rápida actualizada desde el embudo.');
        try {
            await persistClientRecord(updated);
            window.closeLeadQuickDrawer();
            showToast(`Ficha de "${updated.company_name}" actualizada.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error guardando ficha: ' + (err.message || err));
        }
    };

    window.openNewClientModal = function (defaultClass) {
        const isPlaced = defaultClass === 'Cliente Contratado';
        document.getElementById('nc-company-name').value = '';
        document.getElementById('nc-legal-name').value = '';
        document.getElementById('nc-rfc').value = '';
        document.getElementById('nc-classification').value = defaultClass || 'Lead por Contratar';
        document.getElementById('nc-stage').value = isPlaced ? 'Máquina Colocada · Onboarding' : 'Prospección Inicial';
        document.getElementById('nc-headcount').value = 150;
        document.getElementById('nc-planned-machines').value = 1;
        document.getElementById('nc-contact-name').value = '';
        document.getElementById('nc-contact-role').value = '';
        document.getElementById('nc-contact-phone').value = '';
        document.getElementById('nc-contact-email').value = '';
        document.getElementById('nc-municipality').value = '';
        const repEl = document.getElementById('nc-sales-rep');
        if (repEl) {
            const defaultRep = isDirectorRep(currentAdmin && currentAdmin.username)
                ? 'Dirección / Cuenta Directa'
                : getSellerDisplayName((currentAdmin && currentAdmin.username) || 'Eduardo');
            repEl.innerHTML = buildSalesRepOptionsHtml(defaultRep);
        }
        document.getElementById('nc-shifts').value = '';
        document.getElementById('nc-address').value = '';
        document.getElementById('nc-spot-area').value = '';
        document.getElementById('nc-next-action').value = isPlaced ? 'Asignar máquina y completar expediente KYC' : 'Enviar Kit Comercial y agendar llamada RH';
        document.getElementById('nc-next-action-date').value = addDaysIso(2);
        document.getElementById('nc-handoff-notes').value = '';
        document.getElementById('modal-new-client').classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    };

    window.closeNewClientModal = function () {
        document.getElementById('modal-new-client').classList.add('hidden');
    };

    window.saveNewClientModal = async function (e) {
        e.preventDefault();
        const g = (id) => (document.getElementById(id)?.value || '').trim();
        const companyName = g('nc-company-name');
        const rfc = g('nc-rfc').toUpperCase();
        if (!companyName) return;

        const dup = findDuplicateClient(companyName, rfc, null);
        if (dup) {
            if (!confirm(`Ya existe una cuenta similar ("${dup.company_name}"). ¿Deseas darla de alta de todos modos?`)) return;
        }

        let st = g('nc-stage');
        let isPlaced = st === 'Máquina Colocada · Onboarding' || g('nc-classification') === 'Cliente Contratado';
        if (isPlaced && currentUserRole !== 'Administrador') {
            alert('Por política comercial, el alta nueva ingresa como máximo en 4- Contrato / KYC; solo pasa a Cartera Activa tras cargar el Contrato Firmado y asignar máquina.');
            st = 'Contrato / KYC en Trámite';
            isPlaced = false;
        }
        const nowIso = new Date().toISOString();
        const rec = normalizeClientRecord({
            id: genUuid(),
            created_at: nowIso,
            updated_at: nowIso,
            company_name: companyName,
            legal_name: g('nc-legal-name'),
            rfc,
            stage: st,
            classification: isPlaced ? 'Cliente Contratado' : 'Lead por Contratar',
            headcount: parseInt(g('nc-headcount'), 10) || 0,
            planned_machines: Math.max(0, parseInt(g('nc-planned-machines'), 10) || 0),
            contact_name: g('nc-contact-name'),
            contact_role: g('nc-contact-role'),
            contact_phone: g('nc-contact-phone'),
            contact_email: g('nc-contact-email'),
            municipality: g('nc-municipality'),
            sales_rep: g('nc-sales-rep') || 'Equipo Comercial',
            shifts: g('nc-shifts'),
            address: g('nc-address'),
            spot_area: g('nc-spot-area'),
            next_action: g('nc-next-action'),
            next_action_date: g('nc-next-action-date'),
            handoff_notes: g('nc-handoff-notes'),
            machine_status: isPlaced ? 'Colocada en sitio · Por coordinar arranque' : 'En prospección / Sin máquina aún',
            commercial_scheme: 'Renta Cero ($0 MXN) · Comodato Integral',
            source_origin: 'Alta Manual Clientes',
            activity_log: [{
                id: genUuid(),
                ts: nowIso,
                type: 'Alta',
                note: `Alta registrada en etapa "${st}".`,
                author: (currentAdmin && currentAdmin.username) || 'Equipo Comercial'
            }]
        });

        try {
            await persistClientRecord(rec);
            window.closeNewClientModal();
            showToast(`"${rec.company_name}" registrado en Base y Embudo.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al guardar alta de cliente: ' + (err.message || err));
        }
    };

    let baseClientsFilters = { search: '', stage: 'ALL', rep: 'ALL', assetState: 'ALL' };
    let baseClientsSort = { key: null, dir: 'asc' };
    let baseClientsPage = 1;
    let baseClientsPageSize = 20;

    window.onBaseClientsFilter = function () {
        const activeEl = document.activeElement;
        const activeId = activeEl ? activeEl.id : '';
        const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
        const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

        baseClientsFilters.search = (document.getElementById('bc-search')?.value || '').trim().toLowerCase();
        baseClientsFilters.stage = document.getElementById('bc-stage')?.value || 'ALL';
        baseClientsFilters.rep = document.getElementById('bc-rep')?.value || 'ALL';
        baseClientsFilters.assetState = document.getElementById('bc-asset')?.value || 'ALL';
        baseClientsPage = 1;
        renderBaseClientsView();

        if (activeId === 'bc-search') {
            const searchEl = document.getElementById('bc-search');
            if (searchEl) {
                searchEl.focus();
                if (selStart !== null && selEnd !== null && typeof searchEl.setSelectionRange === 'function') {
                    try { searchEl.setSelectionRange(selStart, selEnd); } catch (_) { }
                }
            }
        }
    };

    window.sortBaseClientsBy = function (key) {
        if (baseClientsSort.key === key) {
            baseClientsSort.dir = baseClientsSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            baseClientsSort.key = key;
            baseClientsSort.dir = 'asc';
        }
        baseClientsPage = 1;
        renderBaseClientsView();
    };

    window.setBaseClientsPage = function (page) {
        const p = parseInt(page, 10) || 1;
        baseClientsPage = Math.max(1, p);
        renderBaseClientsView();
        const wrap = document.getElementById('base-clients-table-wrap');
        if (wrap) wrap.scrollTop = 0;
    };

    window.setBaseClientsPageSize = function (val) {
        baseClientsPageSize = val === 'ALL' ? 'ALL' : Math.max(1, parseInt(val, 10) || 20);
        baseClientsPage = 1;
        renderBaseClientsView();
    };

    function getFilteredBaseClients() {
        return allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            const linked = getClientAssignedAssets(c);
            const isPlaced = st === 'Máquina Colocada · Onboarding';
            if (baseClientsFilters.stage === 'IN_FUNNEL' && (isPlaced || st === 'Pausado / Descartado')) return false;
            else if (baseClientsFilters.stage === 'IN_PORTFOLIO' && !isPlaced) return false;
            else if (baseClientsFilters.stage !== 'ALL' && baseClientsFilters.stage !== 'IN_FUNNEL' && baseClientsFilters.stage !== 'IN_PORTFOLIO' && st !== baseClientsFilters.stage) return false;
            if (baseClientsFilters.rep !== 'ALL' && getSellerDisplayName(c.sales_rep) !== baseClientsFilters.rep) return false;
            if (baseClientsFilters.assetState === 'ASSIGNED' && linked.length === 0) return false;
            if (baseClientsFilters.assetState === 'PLACED_MISSING' && !(isPlaced && linked.length === 0)) return false;
            if (baseClientsFilters.assetState === 'UNASSIGNED' && linked.length > 0) return false;
            if (baseClientsFilters.search) {
                const hay = `${c.company_name} ${c.legal_name} ${c.rfc} ${c.contact_name} ${c.contact_email} ${c.contact_phone} ${c.municipality} ${linked.map(a => a.id).join(' ')}`.toLowerCase();
                if (!hay.includes(baseClientsFilters.search)) return false;
            }
            return true;
        });
    }

    function getBaseClientSortValue(c, key) {
        switch (key) {
            case 'company_name': return (c.company_name || '').trim();
            case 'stage': {
                const st = canonicalStage(c.stage, c.classification);
                return (STAGE_SHORT[st] || st || '').trim();
            }
            case 'contact_name': return (c.contact_name || '').trim();
            case 'contact_phone': return (c.contact_phone || '').trim();
            case 'contact_email': return (c.contact_email || '').trim();
            case 'municipality': return (c.municipality || '').trim();
            case 'headcount': return Number(c.headcount || 0);
            case 'planned_machines': return Number(c.planned_machines || 0);
            case 'assets': return getClientAssignedAssets(c).map(a => a.id).join(', ');
            case 'sales_rep': return (c.sales_rep || '').trim();
            default: return '';
        }
    }

    function sortBaseClientsList(list) {
        if (!baseClientsSort.key) return [...list];
        const key = baseClientsSort.key;
        const mult = baseClientsSort.dir === 'asc' ? 1 : -1;
        const isNum = key === 'headcount' || key === 'planned_machines';

        return [...list].sort((a, b) => {
            const va = getBaseClientSortValue(a, key);
            const vb = getBaseClientSortValue(b, key);
            if (isNum) {
                return (va - vb) * mult;
            }
            const sa = String(va || '').trim();
            const sb = String(vb || '').trim();
            const ea = !sa || sa === '—';
            const eb = !sb || sb === '—';
            if (ea && eb) return 0;
            if (ea) return 1;
            if (eb) return -1;
            return sa.localeCompare(sb, 'es', { numeric: true, sensitivity: 'base' }) * mult;
        });
    }

    function renderBaseClientsView() {
        const container = document.getElementById('pview-base-clientes');
        if (!container) return;

        const reps = [...new Set(allB2bClients.map(c => getSellerDisplayName(c.sales_rep)))];
        const filtered = sortBaseClientsList(getFilteredBaseClients());
        const totalRows = filtered.length;
        const isAll = baseClientsPageSize === 'ALL';
        const effectiveSize = isAll ? Math.max(1, totalRows) : baseClientsPageSize;
        const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));
        if (baseClientsPage > totalPages) baseClientsPage = totalPages;
        if (baseClientsPage < 1) baseClientsPage = 1;

        const startIdx = isAll ? 0 : (baseClientsPage - 1) * effectiveSize;
        const endIdx = isAll ? totalRows : Math.min(totalRows, startIdx + effectiveSize);
        const pageItems = filtered.slice(startIdx, endIdx);

        const totalPlaced = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding');
        const missingAssetsCount = totalPlaced.filter(c => getClientAssignedAssets(c).length === 0).length;

        const thSort = (key, label) => {
            const active = baseClientsSort.key === key;
            const cls = active ? `p-th-sortable sort-${baseClientsSort.dir}` : 'p-th-sortable';
            const ind = active ? (baseClientsSort.dir === 'asc' ? '↑' : '↓') : '⇅';
            return `<th class="${cls}" onclick="sortBaseClientsBy('${key}')" title="Clic para ordenar ascendente / descendente">${label}<span class="p-sort-ind">${ind}</span></th>`;
        };

        const rowsHtml = pageItems.length ? pageItems.map(c => {
            const st = canonicalStage(c.stage, c.classification);
            const linked = getClientAssignedAssets(c);
            const isPlaced = st === 'Máquina Colocada · Onboarding';
            const assetCell = linked.length > 0
                ? `<span class="p-badge p-badge-emerald">${escapeHtml(linked.map(a => a.id).join(', '))}</span>`
                : (isPlaced
                    ? `<span class="p-badge p-badge-red" style="cursor:pointer;" onclick="openAssignAssetForClient('${c.id}')">⚠ Pendiente asignar</span>`
                    : `<span class="p-badge p-badge-slate">Sin asignar</span>`);
            const waDigits = (c.contact_phone || '').replace(/\D/g, '');
            const waUrl = waDigits ? `https://wa.me/${waDigits.length === 10 ? '52' + waDigits : waDigits}` : '';

            return `
                <tr>
                    <td><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openLeadQuickDrawer('${c.id}')">${escapeHtml(c.company_name || 'Sin nombre')}</strong></td>
                    <td><span class="p-badge p-badge-slate">${escapeHtml(STAGE_SHORT[st] || st)}</span></td>
                    <td>${escapeHtml(c.contact_name || '—')}</td>
                    <td>${waUrl ? `<a href="${waUrl}" target="_blank" style="color:var(--p-emerald);font-weight:700;text-decoration:none;">${escapeHtml(c.contact_phone)}</a>` : escapeHtml(c.contact_phone || '—')}</td>
                    <td>${c.contact_email ? `<a href="mailto:${escapeHtml(c.contact_email)}" style="color:var(--p-cobalt);text-decoration:none;">${escapeHtml(c.contact_email)}</a>` : '—'}</td>
                    <td>${escapeHtml(c.municipality || '—')}</td>
                    <td>${c.headcount || 0} emp.</td>
                    <td>${c.planned_machines || 0} máq.</td>
                    <td>${assetCell}</td>
                    <td>${escapeHtml(c.sales_rep || '—')}</td>
                    <td>
                        <div style="display:flex; gap:5px;">
                            <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openLeadQuickDrawer('${c.id}')">Ficha</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="openAssignAssetForClient('${c.id}')">Asignar Activo</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="openShareKitMailModal('${c.id}')">Mail</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="openShareClientModal('${c.id}')">Liga</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('') : `<tr><td colspan="11" style="text-align:center; padding:28px; color:var(--p-muted);">No hay clientes/leads que coincidan con los filtros.</td></tr>`;

        const shownFrom = totalRows === 0 ? 0 : startIdx + 1;
        const shownTo = totalRows === 0 ? 0 : endIdx;

        container.innerHTML = `
            <div class="p-kpi-grid" style="margin-bottom:16px;">
                <div class="p-kpi-card"><div class="p-kpi-label">Total Base Clientes y Leads</div><div class="p-kpi-val">${allB2bClients.length}</div><div class="p-kpi-sub">Registros sincronizados en Supabase</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Con Correo / Contacto</div><div class="p-kpi-val" style="color:var(--p-cobalt);">${allB2bClients.filter(c => c.contact_email || c.contact_phone).length}</div><div class="p-kpi-sub">Listos para seguimiento comercial</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Con Activo Asignado</div><div class="p-kpi-val" style="color:var(--p-emerald);">${allB2bClients.filter(c => getClientAssignedAssets(c).length > 0).length}</div><div class="p-kpi-sub">Vinculados a relación de activos</div></div>
                <div class="p-kpi-card ${missingAssetsCount > 0 ? 'danger-tint' : ''}"><div class="p-kpi-label" style="${missingAssetsCount > 0 ? 'color:#dc2626;' : ''}">Colocadas Pendientes Activo</div><div class="p-kpi-val" style="${missingAssetsCount > 0 ? 'color:#dc2626;' : ''}">${missingAssetsCount}</div><div class="p-kpi-sub">En Colocada/Activo sin máquina ligada</div></div>
            </div>

            <div class="p-card" style="margin-bottom:14px; padding:14px 16px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                    <div style="display:flex; gap:8px; flex-wrap:wrap; flex:1; min-width:280px;">
                        <input id="bc-search" type="text" value="${escapeHtml(baseClientsFilters.search)}" placeholder="Buscar empresa, contacto, mail, tel, máquina..." oninput="onBaseClientsFilter()" style="max-width:250px;">
                        <select id="bc-stage" onchange="onBaseClientsFilter()" style="max-width:195px;">
                            <option value="ALL">Todas (Embudo + Cartera)</option>
                            <option value="IN_FUNNEL" ${baseClientsFilters.stage === 'IN_FUNNEL' ? 'selected' : ''}>Solo en Embudo (1–4)</option>
                            <option value="IN_PORTFOLIO" ${baseClientsFilters.stage === 'IN_PORTFOLIO' ? 'selected' : ''}>Solo Cartera Activa (5)</option>
                            ${PIPELINE_STAGES.map(s => `<option value="${escapeHtml(s)}" ${baseClientsFilters.stage === s ? 'selected' : ''}>${escapeHtml(STAGE_SHORT[s] || s)}</option>`).join('')}
                        </select>
                        <select id="bc-asset" onchange="onBaseClientsFilter()" style="max-width:205px;">
                            <option value="ALL">Todos los activos</option>
                            <option value="ASSIGNED" ${baseClientsFilters.assetState === 'ASSIGNED' ? 'selected' : ''}>Con activo asignado</option>
                            <option value="PLACED_MISSING" ${baseClientsFilters.assetState === 'PLACED_MISSING' ? 'selected' : ''}>Colocada · Pendiente activo</option>
                            <option value="UNASSIGNED" ${baseClientsFilters.assetState === 'UNASSIGNED' ? 'selected' : ''}>Sin activo aún</option>
                        </select>
                        <select id="bc-rep" onchange="onBaseClientsFilter()" style="max-width:165px;">
                            <option value="ALL">Todos ejecutivos</option>
                            ${reps.map(r => `<option value="${escapeHtml(r)}" ${baseClientsFilters.rep === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                        </select>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button type="button" class="p-btn p-btn-xs" onclick="exportBaseClientsCsv()">Exportar CSV</button>
                        <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="exportBaseClientsExcel()">Exportar Excel</button>
                        <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openNewClientModal('Lead por Contratar')">+ Alta Cliente / Lead</button>
                    </div>
                </div>
            </div>

            <div id="base-clients-table-wrap" class="p-table-wrap p-table-wrap-scroll">
                <table class="p-table" data-custom-sort="true">
                    <thead>
                        <tr>
                            ${thSort('company_name', 'Empresa')}
                            ${thSort('stage', 'Etapa')}
                            ${thSort('contact_name', 'Contacto')}
                            ${thSort('contact_phone', 'Teléfono / WA')}
                            ${thSort('contact_email', 'Correo')}
                            ${thSort('municipality', 'Municipio')}
                            ${thSort('headcount', 'Plantilla')}
                            ${thSort('planned_machines', 'Máq. Acordadas')}
                            ${thSort('assets', 'Activos Asignados')}
                            ${thSort('sales_rep', 'Ejecutivo')}
                            <th data-no-sort="true">Acciones</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
            <div class="p-table-pager">
                <div>Mostrando <strong>${shownFrom}–${shownTo}</strong> de <strong>${totalRows}</strong> clientes/leads · Desliza vertical y horizontalmente dentro de la tabla</div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <select aria-label="Registros por página" onchange="setBaseClientsPageSize(this.value)">
                        <option value="20" ${baseClientsPageSize === 20 ? 'selected' : ''}>20 por página</option>
                        <option value="50" ${baseClientsPageSize === 50 ? 'selected' : ''}>50 por página</option>
                        <option value="ALL" ${baseClientsPageSize === 'ALL' ? 'selected' : ''}>Ver todos (${totalRows})</option>
                    </select>
                    <button type="button" class="p-btn p-btn-xs" onclick="setBaseClientsPage(${baseClientsPage - 1})" ${baseClientsPage <= 1 ? 'disabled' : ''}>← Anterior</button>
                    <span style="font-weight:700;">Pág. ${baseClientsPage} / ${totalPages}</span>
                    <button type="button" class="p-btn p-btn-xs" onclick="setBaseClientsPage(${baseClientsPage + 1})" ${baseClientsPage >= totalPages ? 'disabled' : ''}>Siguiente →</button>
                </div>
            </div>
        `;
    }

    function buildExportRows() {
        return sortBaseClientsList(getFilteredBaseClients()).map(c => {
            const linked = getClientAssignedAssets(c);
            return {
                Empresa: c.company_name || '',
                'Razón Social': c.legal_name || '',
                RFC: c.rfc || '',
                Clasificación: c.classification || '',
                Etapa: STAGE_SHORT[canonicalStage(c.stage, c.classification)] || canonicalStage(c.stage, c.classification),
                Contacto: c.contact_name || '',
                Puesto: c.contact_role || '',
                Teléfono: c.contact_phone || '',
                Correo: c.contact_email || '',
                Municipio: c.municipality || '',
                Dirección: c.address || '',
                Plantilla: c.headcount || 0,
                'Máq. a Contratar': c.planned_machines || 0,
                'Activos Asignados': linked.map(a => a.id).join(', ') || 'Sin asignar',
                Ejecutivo: c.sales_rep || '',
                'Siguiente Acción': c.next_action || '',
                'Fecha Compromiso': c.next_action_date || ''
            };
        });
    }

    window.exportBaseClientsExcel = function () {
        const rows = buildExportRows();
        if (!rows.length) return showToast('No hay filas filtradas para exportar.');
        if (typeof XLSX === 'undefined') return window.exportBaseClientsCsv();
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Clientes_Snackeando');
        XLSX.writeFile(wb, `Base_Clientes_B2B_Snackeando_${todayIso()}.xlsx`);
        showToast(`Excel exportado (${rows.length} registros).`);
    };

    function downloadCsvRows(rows, filename) {
        if (!rows.length) return showToast('No hay filas filtradas para exportar.');
        const headers = Object.keys(rows[0]);
        const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = [headers.map(esc).join(','), ...rows.map(r => headers.map(h => esc(r[h])).join(','))].join('\r\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`CSV exportado (${rows.length} registros).`);
    }

    window.exportBaseClientsCsv = function () {
        downloadCsvRows(buildExportRows(), `Base_Clientes_B2B_Snackeando_${todayIso()}.csv`);
    };

    // ------------------------------------------------------------------
    // 4C. DIRECTORIO +100 EMPLEADOS EN VIVO (GOOGLE SHEETS / DRIVE)
    // ------------------------------------------------------------------
    const DIRECTORY_SHEETS_API = 'https://script.google.com/macros/s/AKfycbz4cRxVhBSNTNwVdNL_NT1TLbhOnpoGChUk-ak20sXckkJbBX3e1G431hDU2ep6kHxw/exec';
    let allDirectory100 = [];
    let directory100Loaded = false;
    let directory100Loading = false;
    let directory100Error = '';
    let directorySheetUrl = '';
    let dirFilters = { search: '', zone: 'ALL', range: 'ALL', contact: 'ALL', funnel: 'ALL' };
    let dirSort = { key: null, dir: 'asc' };
    let dirPage = 1;
    let dirPageSize = 20;

    function resolveDirZoneBucket(row) {
        const muni = String(row.Municipio || '').toLowerCase();
        const zona = String(row.Zona_Parque_Industrial || '').toLowerCase();
        if (muni.includes('lerma')) return 'Lerma';
        if (muni.includes('ocoyoacac')) return 'Ocoyoacac';
        if (zona.includes('toluca 2000')) return 'Toluca 2000';
        return 'Toluca otros';
    }

    function normalizeDirectoryRow(r) {
        const cleanDigits = String(r.Telefono_10 || '').replace(/\D/g, '').slice(-10);
        return {
            ...r,
            ID: String(r.ID || ''),
            Empresa: String(r.Empresa || r.Razon_Social || ''),
            Razon_Social: String(r.Razon_Social || ''),
            Municipio: String(r.Municipio || ''),
            Zona_Parque_Industrial: String(r.Zona_Parque_Industrial || ''),
            Giro: String(r.Giro || ''),
            Empleados_Confirmados: String(r.Empleados_Confirmados || ''),
            Estrato_INEGI: String(r.Estrato_INEGI || ''),
            Telefono_10: String(r.Telefono_10 || ''),
            Correo: String(r.Correo || '').trim(),
            Sitio_Web: String(r.Sitio_Web || '').trim(),
            Rating_Google: r.Rating_Google === '' || r.Rating_Google === null || r.Rating_Google === undefined ? '' : Number(r.Rating_Google),
            Resenas_Google: Number(r.Resenas_Google || 0),
            Dolor_Detectado: String(r.Dolor_Detectado || ''),
            _clean10: cleanDigits.length === 10 ? cleanDigits : '',
            _zoneBucket: resolveDirZoneBucket(r)
        };
    }

    async function loadDirectory100Data(forceRefresh) {
        if (directory100Loading) return;
        if (directory100Loaded && !forceRefresh) return;
        directory100Loading = true;
        directory100Error = '';
        if (activePulsoView === 'directorio') renderDirectory100View();

        try {
            const resp = await fetch(`${DIRECTORY_SHEETS_API}?action=list`);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            if (!data.ok) throw new Error(data.error || 'Error leyendo Google Sheets');
            if (data.sheet_url) directorySheetUrl = String(data.sheet_url);
            const rawList = Array.isArray(data.records) ? data.records : [];
            allDirectory100 = rawList
                .filter(r => ['6', '7'].includes(String(r.Estrato_INEGI || '').trim()))
                .map(normalizeDirectoryRow);
            directory100Loaded = true;
        } catch (err) {
            directory100Error = err && err.message ? err.message : String(err);
        } finally {
            directory100Loading = false;
            updateSidebarCounters();
            if (activePulsoView === 'directorio') {
                renderDirectory100View();
                if (window.lucide) lucide.createIcons();
            }
        }
    }

    window.refreshDirectory100 = function () {
        loadDirectory100Data(true);
    };

    function findFunnelMatchForDirectory(row) {
        if (!row) return null;
        const nEmp = normalizeCompanyKey(row.Empresa);
        const nRaz = normalizeCompanyKey(row.Razon_Social);
        const p10 = row._clean10 || '';
        return allB2bClients.find(c => {
            const cName = normalizeCompanyKey(c.company_name);
            const cLegal = normalizeCompanyKey(c.legal_name);
            const cPhone = String(c.contact_phone || '').replace(/\D/g, '').slice(-10);
            if (nEmp && cName && (cName === nEmp || (nEmp.length >= 5 && cName.includes(nEmp)) || (cName.length >= 5 && nEmp.includes(cName)))) return true;
            if (nRaz && cLegal && cLegal === nRaz) return true;
            if (p10 && cPhone && p10 === cPhone) return true;
            return false;
        }) || null;
    }

    window.onDirectoryFilterChange = function () {
        const activeEl = document.activeElement;
        const activeId = activeEl ? activeEl.id : '';
        const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
        const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

        dirFilters.search = (document.getElementById('dir-search')?.value || '').trim().toLowerCase();
        dirFilters.zone = document.getElementById('dir-zone')?.value || 'ALL';
        dirFilters.range = document.getElementById('dir-range')?.value || 'ALL';
        dirFilters.contact = document.getElementById('dir-contact')?.value || 'ALL';
        dirFilters.funnel = document.getElementById('dir-funnel')?.value || 'ALL';
        dirPage = 1;
        renderDirectory100View();

        if (activeId === 'dir-search') {
            const el = document.getElementById('dir-search');
            if (el) {
                el.focus();
                if (selStart !== null && selEnd !== null && typeof el.setSelectionRange === 'function') {
                    try { el.setSelectionRange(selStart, selEnd); } catch (_) { }
                }
            }
        }
    };

    window.sortDirectoryBy = function (key) {
        if (dirSort.key === key) {
            dirSort.dir = dirSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            dirSort.key = key;
            dirSort.dir = 'asc';
        }
        dirPage = 1;
        renderDirectory100View();
    };

    window.setDirectoryPage = function (page) {
        dirPage = Math.max(1, parseInt(page, 10) || 1);
        renderDirectory100View();
        const wrap = document.getElementById('dir-table-wrap');
        if (wrap) wrap.scrollTop = 0;
    };

    window.setDirectoryPageSize = function (val) {
        dirPageSize = val === 'ALL' ? 'ALL' : Math.max(1, parseInt(val, 10) || 20);
        dirPage = 1;
        renderDirectory100View();
    };

    function getFilteredDirectoryRows() {
        return allDirectory100.filter(r => {
            if (dirFilters.zone !== 'ALL' && r._zoneBucket !== dirFilters.zone) return false;
            if (dirFilters.range !== 'ALL' && r.Estrato_INEGI !== dirFilters.range) return false;
            if (dirFilters.contact === 'ANY' && !r.Telefono_10 && !r.Correo) return false;
            if (dirFilters.contact === 'PHONE' && !r.Telefono_10) return false;
            if (dirFilters.contact === 'EMAIL' && !r.Correo) return false;
            if (dirFilters.funnel === 'IN' && !findFunnelMatchForDirectory(r)) return false;
            if (dirFilters.funnel === 'OUT' && findFunnelMatchForDirectory(r)) return false;
            if (dirFilters.search) {
                const hay = `${r.Empresa} ${r.Razon_Social} ${r.Zona_Parque_Industrial} ${r.Municipio} ${r.Telefono_10} ${r.Correo} ${r.Giro}`.toLowerCase();
                if (!hay.includes(dirFilters.search)) return false;
            }
            return true;
        });
    }

    function sortDirectoryList(list) {
        if (!dirSort.key) return [...list];
        const key = dirSort.key;
        const mult = dirSort.dir === 'asc' ? 1 : -1;
        return [...list].sort((a, b) => {
            if (key === 'Rating_Google') {
                const na = a.Rating_Google === '' ? -1 : Number(a.Rating_Google);
                const nb = b.Rating_Google === '' ? -1 : Number(b.Rating_Google);
                if (na === -1 && nb === -1) return 0;
                if (na === -1) return 1;
                if (nb === -1) return -1;
                return (na - nb) * mult;
            }
            if (key === 'Estrato_INEGI') {
                return (Number(a.Estrato_INEGI || 0) - Number(b.Estrato_INEGI || 0)) * mult;
            }
            let va = '';
            let vb = '';
            if (key === '_funnel') {
                va = findFunnelMatchForDirectory(a) ? '1 En Embudo' : '2 Disponible';
                vb = findFunnelMatchForDirectory(b) ? '1 En Embudo' : '2 Disponible';
            } else {
                va = String(a[key] || '').trim();
                vb = String(b[key] || '').trim();
            }
            const ea = !va;
            const eb = !vb;
            if (ea && eb) return 0;
            if (ea) return 1;
            if (eb) return -1;
            return va.localeCompare(vb, 'es', { numeric: true, sensitivity: 'base' }) * mult;
        });
    }

    function renderDirectory100View() {
        const container = document.getElementById('pview-directorio');
        if (!container) return;

        if (!directory100Loaded && !directory100Loading && !directory100Error) {
            loadDirectory100Data(false);
        }

        const driveUrl = directorySheetUrl || 'https://drive.google.com/drive/search?q=Empresas_100_Mas';

        if (directory100Loading && allDirectory100.length === 0) {
            container.innerHTML = `<div class="p-card" style="text-align:center; padding:42px; color:var(--p-muted);">Sincronizando directorio industrial +100 empleados desde Google Sheets...</div>`;
            return;
        }

        if (directory100Error && allDirectory100.length === 0) {
            container.innerHTML = `
                <div class="p-card" style="text-align:center; padding:36px;">
                    <div style="color:#dc2626; font-weight:800; margin-bottom:8px;">No se pudo conectar con Google Sheets (${escapeHtml(directory100Error)})</div>
                    <div style="display:flex; gap:10px; justify-content:center;">
                        <button type="button" class="p-btn p-btn-primary" onclick="refreshDirectory100()">↻ Reintentar</button>
                        <a href="${escapeHtml(driveUrl)}" target="_blank" rel="noopener noreferrer" class="p-btn">Abrir en Drive</a>
                    </div>
                </div>
            `;
            return;
        }

        const withPhone = allDirectory100.filter(r => r.Telefono_10).length;
        const withEmail = allDirectory100.filter(r => r.Correo).length;
        const inFunnelCount = allDirectory100.filter(r => findFunnelMatchForDirectory(r)).length;

        const sorted = sortDirectoryList(getFilteredDirectoryRows());
        const totalRows = sorted.length;
        const isAll = dirPageSize === 'ALL';
        const effSize = isAll ? Math.max(1, totalRows) : dirPageSize;
        const totalPages = Math.max(1, Math.ceil(totalRows / effSize));
        if (dirPage > totalPages) dirPage = totalPages;
        if (dirPage < 1) dirPage = 1;

        const startIdx = isAll ? 0 : (dirPage - 1) * effSize;
        const endIdx = isAll ? totalRows : Math.min(totalRows, startIdx + effSize);
        const pageItems = sorted.slice(startIdx, endIdx);

        const thDirSort = (key, label) => {
            const active = dirSort.key === key;
            const cls = active ? `p-th-sortable sort-${dirSort.dir}` : 'p-th-sortable';
            const ind = active ? (dirSort.dir === 'asc' ? '↑' : '↓') : '⇅';
            return `<th class="${cls}" onclick="sortDirectoryBy('${key}')" title="Clic para ordenar ascendente / descendente">${label}<span class="p-sort-ind">${ind}</span></th>`;
        };

        const rowsHtml = pageItems.length ? pageItems.map(r => {
            const match = findFunnelMatchForDirectory(r);
            const waUrl = r._clean10 ? `https://wa.me/${r._clean10.length === 10 ? '52' + r._clean10 : r._clean10}` : '';
            const webHref = r.Sitio_Web ? (/^https?:\/\//i.test(r.Sitio_Web) ? r.Sitio_Web : `https://${r.Sitio_Web}`) : '';
            const ratingBadge = r.Rating_Google !== '' ? `⭐ ${r.Rating_Google}${r.Resenas_Google ? ` (${r.Resenas_Google})` : ''}` : '—';
            const empBadgeCls = r.Estrato_INEGI === '7' ? 'p-badge-indigo' : 'p-badge-slate';
            const zoneBadgeCls = r._zoneBucket === 'Toluca 2000' ? 'p-badge-emerald' : 'p-badge-slate';

            return `
                <tr>
                    <td style="max-width:210px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(r.Razon_Social || r.Empresa)}"><strong>${escapeHtml(r.Empresa)}</strong></td>
                    <td style="max-width:210px; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(r.Zona_Parque_Industrial)}"><span class="p-badge ${zoneBadgeCls}">${escapeHtml(r.Zona_Parque_Industrial || r.Municipio)}</span></td>
                    <td>${escapeHtml(r.Municipio)}</td>
                    <td><span class="p-badge ${empBadgeCls}">${escapeHtml(r.Empleados_Confirmados)}</span></td>
                    <td>${waUrl ? `<a href="${waUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--p-emerald);font-weight:700;text-decoration:none;">${escapeHtml(r.Telefono_10)}</a>` : (r.Telefono_10 ? escapeHtml(r.Telefono_10) : '—')}</td>
                    <td>${r.Correo ? `<a href="mailto:${escapeHtml(r.Correo)}" style="color:var(--p-cobalt);text-decoration:none;">${escapeHtml(r.Correo)}</a>` : '—'}</td>
                    <td style="max-width:170px; overflow:hidden; text-overflow:ellipsis;">${webHref ? `<a href="${escapeHtml(webHref)}" target="_blank" rel="noopener noreferrer" style="color:var(--p-indigo);text-decoration:none;">${escapeHtml(r.Sitio_Web.replace(/^https?:\/\//i, ''))}</a>` : '—'}</td>
                    <td>${escapeHtml(ratingBadge)}</td>
                    <td>${match ? `<span class="p-badge p-badge-emerald">✓ En Embudo</span>` : `<span class="p-badge p-badge-slate">Disponible</span>`}</td>
                    <td>
                        ${match
                            ? `<button type="button" class="p-btn p-btn-xs" onclick="openLeadQuickDrawer('${match.id}')">Ver Ficha</button>`
                            : `<button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="promoteDirectoryToLead('${escapeHtml(r.ID)}')">+ Pasar a Embudo</button>`
                        }
                    </td>
                </tr>
            `;
        }).join('') : `<tr><td colspan="10" style="text-align:center; padding:28px; color:var(--p-muted);">No hay empresas que coincidan con los filtros seleccionados.</td></tr>`;

        const shownFrom = totalRows === 0 ? 0 : startIdx + 1;
        const shownTo = totalRows === 0 ? 0 : endIdx;

        container.innerHTML = `
            <div class="p-kpi-grid" style="margin-bottom:16px;">
                <div class="p-kpi-card"><div class="p-kpi-label">Universo +100 Empleados</div><div class="p-kpi-val" style="color:var(--p-indigo);">${allDirectory100.length}</div><div class="p-kpi-sub">Toluca 2000, Toluca, Lerma y Ocoyoacac</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Con Teléfono / Celular</div><div class="p-kpi-val" style="color:var(--p-emerald);">${withPhone}</div><div class="p-kpi-sub">Directo para llamada o WhatsApp</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Con Correo Corporativo</div><div class="p-kpi-val" style="color:var(--p-cobalt);">${withEmail}</div><div class="p-kpi-sub">Listas para envío de Kit Mail</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Ya en tu Embudo B2B</div><div class="p-kpi-val">${inFunnelCount}</div><div class="p-kpi-sub">${allDirectory100.length - inFunnelCount} disponibles por prospectar</div></div>
            </div>

            <div class="p-card" style="margin-bottom:14px; padding:14px 16px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                    <div style="display:flex; gap:8px; flex-wrap:wrap; flex:1; min-width:280px;">
                        <input id="dir-search" type="text" value="${escapeHtml(dirFilters.search)}" placeholder="Buscar empresa, zona, tel, correo, giro..." oninput="onDirectoryFilterChange()" style="max-width:240px;">
                        <select id="dir-zone" onchange="onDirectoryFilterChange()" style="max-width:165px;">
                            <option value="ALL">Todas las zonas</option>
                            <option value="Toluca 2000" ${dirFilters.zone === 'Toluca 2000' ? 'selected' : ''}>Toluca 2000</option>
                            <option value="Toluca otros" ${dirFilters.zone === 'Toluca otros' ? 'selected' : ''}>Toluca (otras zonas)</option>
                            <option value="Lerma" ${dirFilters.zone === 'Lerma' ? 'selected' : ''}>Lerma</option>
                            <option value="Ocoyoacac" ${dirFilters.zone === 'Ocoyoacac' ? 'selected' : ''}>Ocoyoacac</option>
                        </select>
                        <select id="dir-range" onchange="onDirectoryFilterChange()" style="max-width:160px;">
                            <option value="ALL">Todos (+100 emp.)</option>
                            <option value="6" ${dirFilters.range === '6' ? 'selected' : ''}>101 a 250 emp.</option>
                            <option value="7" ${dirFilters.range === '7' ? 'selected' : ''}>251+ empleados</option>
                        </select>
                        <select id="dir-contact" onchange="onDirectoryFilterChange()" style="max-width:185px;">
                            <option value="ALL">Todo contacto</option>
                            <option value="ANY" ${dirFilters.contact === 'ANY' ? 'selected' : ''}>Con Teléfono o Correo</option>
                            <option value="PHONE" ${dirFilters.contact === 'PHONE' ? 'selected' : ''}>Solo con Teléfono</option>
                            <option value="EMAIL" ${dirFilters.contact === 'EMAIL' ? 'selected' : ''}>Solo con Correo</option>
                        </select>
                        <select id="dir-funnel" onchange="onDirectoryFilterChange()" style="max-width:165px;">
                            <option value="ALL">Todos (Embudo)</option>
                            <option value="OUT" ${dirFilters.funnel === 'OUT' ? 'selected' : ''}>Disponibles</option>
                            <option value="IN" ${dirFilters.funnel === 'IN' ? 'selected' : ''}>Ya en Embudo</option>
                        </select>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button type="button" class="p-btn p-btn-xs" onclick="refreshDirectory100()">↻ Sincronizar</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="exportDirectoryCsv()">Exportar CSV</button>
                        <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="exportDirectoryExcel()">Exportar Excel</button>
                        <a href="${escapeHtml(driveUrl)}" target="_blank" rel="noopener noreferrer" class="p-btn p-btn-xs p-btn-primary">Abrir en Drive</a>
                    </div>
                </div>
            </div>

            <div id="dir-table-wrap" class="p-table-wrap p-table-wrap-scroll">
                <table class="p-table" data-custom-sort="true">
                    <thead>
                        <tr>
                            ${thDirSort('Empresa', 'Empresa')}
                            ${thDirSort('Zona_Parque_Industrial', 'Zona / Parque')}
                            ${thDirSort('Municipio', 'Municipio')}
                            ${thDirSort('Estrato_INEGI', 'Empleados')}
                            ${thDirSort('Telefono_10', 'Teléfono / Celular')}
                            ${thDirSort('Correo', 'Correo')}
                            ${thDirSort('Sitio_Web', 'Sitio Web')}
                            ${thDirSort('Rating_Google', 'Rating')}
                            ${thDirSort('_funnel', 'Embudo')}
                            <th data-no-sort="true">Acción</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
            <div class="p-table-pager">
                <div>Mostrando <strong>${shownFrom}–${shownTo}</strong> de <strong>${totalRows}</strong> empresas +100 empleados · Fuente en vivo: Google Sheets</div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <select aria-label="Registros por página" onchange="setDirectoryPageSize(this.value)">
                        <option value="20" ${dirPageSize === 20 ? 'selected' : ''}>20 por página</option>
                        <option value="50" ${dirPageSize === 50 ? 'selected' : ''}>50 por página</option>
                        <option value="ALL" ${dirPageSize === 'ALL' ? 'selected' : ''}>Ver todos (${totalRows})</option>
                    </select>
                    <button type="button" class="p-btn p-btn-xs" onclick="setDirectoryPage(${dirPage - 1})" ${dirPage <= 1 ? 'disabled' : ''}>← Anterior</button>
                    <span style="font-weight:700;">Pág. ${dirPage} / ${totalPages}</span>
                    <button type="button" class="p-btn p-btn-xs" onclick="setDirectoryPage(${dirPage + 1})" ${dirPage >= totalPages ? 'disabled' : ''}>Siguiente →</button>
                </div>
            </div>
        `;
    }

    window.promoteDirectoryToLead = async function (dirId) {
        const row = allDirectory100.find(r => r.ID === String(dirId));
        if (!row) return;
        const existing = findFunnelMatchForDirectory(row);
        if (existing) {
            showToast(`"${existing.company_name}" ya está en tu embudo.`);
            return window.openLeadQuickDrawer(existing.id);
        }

        const nowIso = new Date().toISOString();
        const estHeadcount = row.Estrato_INEGI === '7' ? 300 : 150;
        const notes = [
            row.Zona_Parque_Industrial ? `Zona: ${row.Zona_Parque_Industrial}` : '',
            row.Giro ? `Giro: ${row.Giro}` : '',
            row.Sitio_Web ? `Web: ${row.Sitio_Web}` : '',
            row.Dolor_Detectado && !row.Dolor_Detectado.startsWith('Sin dolores') ? `Dolor Google: ${row.Dolor_Detectado}` : ''
        ].filter(Boolean).join(' | ');

        const rec = normalizeClientRecord({
            id: genUuid(),
            created_at: nowIso,
            updated_at: nowIso,
            company_name: row.Empresa,
            legal_name: row.Razon_Social,
            stage: 'Prospección Inicial',
            classification: 'Lead por Contratar',
            headcount: estHeadcount,
            planned_machines: 1,
            contact_phone: row.Telefono_10,
            contact_email: row.Correo,
            municipality: row.Zona_Parque_Industrial || row.Municipio,
            sales_rep: (currentAdmin && currentAdmin.username) || 'Equipo Comercial',
            next_action: 'Enviar Kit Comercial / primer contacto',
            next_action_date: addDaysIso(3),
            handoff_notes: notes,
            machine_status: 'En prospección / Sin máquina aún',
            commercial_scheme: 'Renta Cero ($0 MXN) · Comodato Integral',
            source_origin: `Directorio +100 (${row.Fuente || 'Google Sheets'})`,
            activity_log: [{
                id: genUuid(),
                ts: nowIso,
                type: 'Alta',
                note: `Importado desde Directorio +100 Emp. (${row.Empleados_Confirmados}).`,
                author: (currentAdmin && currentAdmin.username) || 'Equipo Comercial'
            }]
        });

        try {
            await persistClientRecord(rec);
            showToast(`"${rec.company_name}" agregado al Embudo (1- Prospección).`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al pasar empresa al embudo: ' + (err.message || err));
        }
    };

    function buildDirectoryExportRows() {
        return sortDirectoryList(getFilteredDirectoryRows()).map(r => ({
            Empresa: r.Empresa,
            'Razón Social': r.Razon_Social,
            'Zona / Parque Industrial': r.Zona_Parque_Industrial,
            Municipio: r.Municipio,
            Empleados: r.Empleados_Confirmados,
            'Teléfono / Celular': r.Telefono_10,
            Correo: r.Correo,
            'Sitio Web': r.Sitio_Web,
            'Rating Google': r.Rating_Google,
            'Dolor Detectado': r.Dolor_Detectado,
            'En Embudo': findFunnelMatchForDirectory(r) ? 'Sí' : 'Disponible'
        }));
    }

    window.exportDirectoryExcel = function () {
        const rows = buildDirectoryExportRows();
        if (!rows.length) return showToast('No hay filas filtradas para exportar.');
        if (typeof XLSX === 'undefined') return window.exportDirectoryCsv();
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Directorio_100_Mas');
        XLSX.writeFile(wb, `Directorio_Empresas_100_Mas_${todayIso()}.xlsx`);
        showToast(`Excel exportado (${rows.length} registros).`);
    };

    window.exportDirectoryCsv = function () {
        downloadCsvRows(buildDirectoryExportRows(), `Directorio_Empresas_100_Mas_${todayIso()}.csv`);
    };

    window.openAssignAssetForClient = function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        // Prefer an unassigned machine from assets_leasing, otherwise open registrar modal prefilled with client
        const avail = allAssetsLeasing.find(a => !a.assigned_client || !a.assigned_client.trim() || ['recibida', 'disponible', 'almacen'].includes((a.status || '').toLowerCase()));
        window.openAssetEditorModal(avail ? avail.id : '', c.company_name);
    };

    // ------------------------------------------------------------------
    // 5. EXPEDIENTE DE CUENTA EN 4 PESTAÑAS
    // ------------------------------------------------------------------
    window.openAccountDossier = function (clientId, tabName) {
        activeDossierId = clientId;
        activeDossierTab = tabName || 'resumen';
        window.switchPulsoView('dossier');
    };

    window.switchDossierTab = function (tabName) {
        activeDossierTab = tabName;
        renderAccountDossierView();
        if (window.lucide) lucide.createIcons();
    };

    function renderAccountDossierView() {
        const container = document.getElementById('pview-dossier');
        if (!container) return;
        const c = allB2bClients.find(x => x.id === activeDossierId);
        if (!c) {
            container.innerHTML = `<div class="p-card">Selecciona una cuenta desde el Embudo o Cartera para ver su expediente.</div>`;
            return;
        }

        const rk = computeClientRisk(c);
        const st = canonicalStage(c.stage, c.classification);
        const kycCount = getClientVaultCount(c);
        const reasons = computeValidationReasons(c);

        const header = `
            <div class="p-card" style="margin-bottom:16px;">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px; flex-wrap:wrap; margin-bottom:14px;">
                    <div>
                        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:6px;">
                            <button type="button" class="p-btn p-btn-xs" onclick="switchPulsoView('embudo')">← Volver</button>
                            <span class="p-badge p-badge-indigo">${escapeHtml(c.classification)}</span>
                            <span class="p-badge ${rk.badge}">${rk.emoji} ${escapeHtml(rk.label)}</span>
                            ${reasons.map(r => `<span class="p-badge p-badge-amber">${escapeHtml(r)}</span>`).join('')}
                        </div>
                        <h2 style="font-size:1.45rem; font-weight:800; color:var(--p-text); margin:0;">${escapeHtml(c.company_name || 'Nueva Cuenta B2B')}</h2>
                        <div style="font-size:0.79rem; color:var(--p-muted); margin-top:2px;">
                            ${escapeHtml(c.legal_name || 'Razón social pendiente')} · ${escapeHtml(c.municipality || 'Sin municipio')} · <strong>${c.headcount || 0} colab.</strong> · Avance ${c.completion_pct}% · KYC ${kycCount}/4
                        </div>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="sendKycRequestWhatsApp('${c.id}')" title="Enviar mensaje prediseñado solicitando documentación por WhatsApp">WA Docs</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="openShareClientModal('${c.id}')">Liga Cliente</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="openShareKitMailModal('${c.id}')">Kit por Mail</button>
                        <button type="button" class="p-btn p-btn-xs" onclick="downloadClientPdfFromPulso('${c.id}')">PDF Ficha</button>
                        ${reasons.length > 0 && currentUserRole !== 'Vendedor' ? `<button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="approveClientValidation('${c.id}')">Aprobar Vo.Bo.</button>` : ''}
                        <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="saveCurrentDossier()">Guardar Cambios</button>
                    </div>
                </div>

                <div class="p-kpi-bar" style="margin:0;"><span style="width:${c.completion_pct}%;"></span></div>
            </div>

            <div class="p-dossier-tabs">
                <button type="button" class="p-dossier-tab ${activeDossierTab === 'resumen' ? 'active' : ''}" onclick="switchDossierTab('resumen')">1. Resumen y Bitácora</button>
                <button type="button" class="p-dossier-tab ${activeDossierTab === 'tecnico' ? 'active' : ''}" onclick="switchDossierTab('tecnico')">2. Levantamiento Técnico y Acceso</button>
                <button type="button" class="p-dossier-tab ${activeDossierTab === 'legal' ? 'active' : ''}" onclick="switchDossierTab('legal')">3. Bóveda Legal, KYC y Contrato</button>
                <button type="button" class="p-dossier-tab ${activeDossierTab === 'activos' ? 'active' : ''}" onclick="switchDossierTab('activos')">4. Activos y Pantalla Mensual</button>
            </div>
        `;

        let bodyHtml = '';
        if (activeDossierTab === 'resumen') {
            const logs = Array.isArray(c.activity_log) ? c.activity_log : [];
            bodyHtml = `
                <div style="display:grid; grid-template-columns:1.35fr 1fr; gap:16px;" class="p-dossier-grid">
                    <div class="p-card">
                        <h3 style="font-size:0.95rem; font-weight:800; margin-bottom:14px;">Datos Generales y Próximo Compromiso</h3>
                        <div class="grid-2" style="gap:12px; margin-bottom:12px;">
                            <div>
                                <label class="field-label">Nombre Comercial *</label>
                                <input id="dos-company-name" type="text" value="${escapeHtml(c.company_name)}">
                            </div>
                            <div>
                                <label class="field-label">Clasificación</label>
                                <select id="dos-classification">
                                    <option value="Lead por Contratar" ${c.classification === 'Lead por Contratar' ? 'selected' : ''}>Lead por Contratar</option>
                                    <option value="Cliente Contratado" ${c.classification === 'Cliente Contratado' ? 'selected' : ''}>Cliente Contratado</option>
                                </select>
                            </div>
                        </div>
                        <div class="grid-4" style="gap:12px; margin-bottom:12px;">
                            <div>
                                <label class="field-label">Etapa Comercial</label>
                                <select id="dos-stage">
                                    ${PIPELINE_STAGES.map(s => `<option value="${escapeHtml(s)}" ${st === s ? 'selected' : ''}>${escapeHtml(STAGE_SHORT[s] || s)}</option>`).join('')}
                                    <option value="Pausado / Descartado" ${st === 'Pausado / Descartado' ? 'selected' : ''}>6- Pausado / Descartado</option>
                                </select>
                            </div>
                            <div>
                                <label class="field-label">Ejecutivo Responsable</label>
                                <select id="dos-sales-rep">${buildSalesRepOptionsHtml(c.sales_rep)}</select>
                            </div>
                            <div>
                                <label class="field-label">Colaboradores</label>
                                <input id="dos-headcount" type="number" min="0" value="${c.headcount || 0}">
                            </div>
                            <div>
                                <label class="field-label">Máq. a Contratar</label>
                                <input id="dos-planned-machines" type="number" min="0" max="99" value="${c.planned_machines || 0}">
                            </div>
                        </div>
                        <div class="grid-2" style="gap:12px; margin-bottom:12px;">
                            <div>
                                <label class="field-label">Municipio / Parque Industrial</label>
                                <input id="dos-municipality" type="text" value="${escapeHtml(c.municipality)}">
                            </div>
                            <div>
                                <label class="field-label">Dirección del Centro de Trabajo</label>
                                <input id="dos-address" type="text" value="${escapeHtml(c.address)}">
                            </div>
                        </div>
                        <div class="grid-4" style="gap:10px; margin-bottom:14px;">
                            <div><label class="field-label">Contacto</label><input id="dos-contact-name" type="text" value="${escapeHtml(c.contact_name)}"></div>
                            <div><label class="field-label">Puesto</label><input id="dos-contact-role" type="text" value="${escapeHtml(c.contact_role)}"></div>
                            <div><label class="field-label">Teléfono / WA</label><input id="dos-contact-phone" type="text" value="${escapeHtml(c.contact_phone)}"></div>
                            <div><label class="field-label">Correo</label><input id="dos-contact-email" type="email" value="${escapeHtml(c.contact_email)}"></div>
                        </div>

                        <div style="border-top:1px solid var(--p-border); padding-top:14px; margin-top:8px;">
                            <div class="grid-2" style="gap:12px; margin-bottom:12px;">
                                <div>
                                    <label class="field-label">Siguiente Acción Obligatoria</label>
                                    <input id="dos-next-action" type="text" value="${escapeHtml(c.next_action || c.next_steps)}" placeholder="Ej. Llamar a RH para confirmar recorrido técnico">
                                </div>
                                <div>
                                    <label class="field-label">Fecha Compromiso</label>
                                    <input id="dos-next-action-date" type="date" value="${escapeHtml(c.next_action_date || '')}">
                                </div>
                            </div>
                            <div>
                                <label class="field-label">Notas Comerciales / Acuerdos de Entrega</label>
                                <textarea id="dos-handoff-notes" style="min-height:70px;">${escapeHtml(c.handoff_notes)}</textarea>
                            </div>
                        </div>
                    </div>

                    <div class="p-card">
                        <h3 style="font-size:0.95rem; font-weight:800; margin-bottom:12px;">Bitácora de Seguimiento</h3>
                        <div style="background:var(--p-bg); border:1px solid var(--p-border); border-radius:10px; padding:12px; margin-bottom:14px;">
                            <div style="display:flex; gap:8px; margin-bottom:8px;">
                                <select id="dos-log-type" style="max-width:140px;">
                                    <option value="Llamada">Llamada</option>
                                    <option value="WhatsApp">WhatsApp</option>
                                    <option value="Correo Kit">Correo Kit</option>
                                    <option value="Visita Técnica">Visita Técnica</option>
                                    <option value="Junta RH">Junta RH</option>
                                    <option value="Nota">Nota</option>
                                </select>
                                <input id="dos-log-nextdate" type="date" title="Actualizar fecha compromiso" style="max-width:145px;">
                            </div>
                            <textarea id="dos-log-note" placeholder="¿Qué ocurrió en este toque y qué sigue?" style="min-height:62px; margin-bottom:8px;"></textarea>
                            <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="appendDossierTouch('${c.id}')">Registrar en Bitácora</button>
                        </div>

                        <div style="max-height:360px; overflow-y:auto; padding-right:4px;">
                            ${logs.length ? logs.map(l => `
                                <div class="p-timeline-item">
                                    <div style="display:flex; justify-content:space-between; gap:6px; margin-bottom:2px;">
                                        <span class="p-badge p-badge-indigo">${escapeHtml(l.type)}</span>
                                        <span style="font-size:0.7rem; color:var(--p-muted);">${formatShortDate(l.ts)} · ${escapeHtml(l.author || '')}</span>
                                    </div>
                                    <div style="font-size:0.8rem; color:var(--p-text-secondary);">${escapeHtml(l.note)}</div>
                                </div>
                            `).join('') : `<div style="font-size:0.8rem; color:var(--p-muted);">Sin toques registrados aún.</div>`}
                        </div>
                    </div>
                </div>

                ${(() => {
                    const docsMap = c.vault_docs || {};
                    const uploadedDocs = VAULT_DOC_TYPES
                        .map(dt => ({ dt, fileObj: docsMap[dt.key] }))
                        .filter(item => item.fileObj && item.fileObj.data_url);
                    return `
                        <div class="p-card" style="margin-top:16px;">
                            <div class="p-section-head">
                                <div>
                                    <span class="p-section-title">Documentos del Expediente (${uploadedDocs.length})</span>
                                    <div class="p-section-sub">Descarga directa de documentos cargados en la bóveda o envío de solicitud por WhatsApp.</div>
                                </div>
                                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                                    <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="sendKycRequestWhatsApp('${c.id}')">Solicitar Docs por WA</button>
                                    <button type="button" class="p-btn p-btn-xs" onclick="copyKycRequestWhatsApp('${c.id}')">Copiar Mensaje WA</button>
                                    <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="switchDossierTab('legal')">Subir / Gestionar en Bóveda</button>
                                </div>
                            </div>
                            ${uploadedDocs.length ? `
                                <div class="p-table-wrap">
                                    <table class="p-table">
                                        <thead>
                                            <tr>
                                                <th>Documento</th>
                                                <th>Archivo</th>
                                                <th>Fecha Carga</th>
                                                <th>Acciones</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            ${uploadedDocs.map(({ dt, fileObj }) => `
                                                <tr>
                                                    <td><strong>${escapeHtml(dt.label)}</strong></td>
                                                    <td>${escapeHtml(fileObj.name)}</td>
                                                    <td>${formatShortDate(fileObj.uploaded_at)}</td>
                                                    <td>
                                                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                                                            <button type="button" class="p-btn p-btn-xs" onclick="previewVaultDoc('${c.id}','${dt.key}')">Ver</button>
                                                            <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="downloadVaultDoc('${c.id}','${dt.key}')">Descargar</button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            `).join('')}
                                        </tbody>
                                    </table>
                                </div>
                            ` : `
                                <div style="font-size:0.82rem; color:var(--p-muted); padding:10px 2px;">
                                    Aún no hay archivos cargados en este expediente. Usa <strong>Solicitar Docs por WA</strong> para pedirlos al cliente o súbelos en la pestaña <strong>3. Bóveda Legal, KYC y Contrato</strong>.
                                </div>
                            `}
                        </div>
                    `;
                })()}
            `;
        } else if (activeDossierTab === 'tecnico') {
            bodyHtml = `
                <div class="p-card">
                    <h3 style="font-size:0.95rem; font-weight:800; margin-bottom:14px;">Perfil Operativo, Factibilidad Técnica y Seguridad de Acceso</h3>
                    <div class="grid-3" style="gap:12px; margin-bottom:14px;">
                        <div>
                            <label class="field-label">Turnos</label>
                            <select id="dos-shifts">
                                <option value="">-- Seleccionar --</option>
                                ${['1 Turno (Matutino)', '2 Turnos (Matutino y Vespertino)', '3 Turnos (Operación 24 horas)', 'Turnos 12x12 / Continuo'].map(o => `<option value="${o}" ${c.shifts === o ? 'selected' : ''}>${o}</option>`).join('')}
                            </select>
                        </div>
                        <div>
                            <label class="field-label">Frecuencia de Nómina</label>
                            <input id="dos-payday" type="text" value="${escapeHtml(c.payday)}" placeholder="Semanal / Catorcenal / Quincenal">
                        </div>
                        <div>
                            <label class="field-label">Forma de Pago Personal</label>
                            <input id="dos-payment-pref" type="text" value="${escapeHtml(c.payment_pref)}">
                        </div>
                    </div>
                    <div class="grid-3" style="gap:12px; margin-bottom:14px;">
                        <div>
                            <label class="field-label">Área de Colocación</label>
                            <input id="dos-spot-area" type="text" value="${escapeHtml(c.spot_area)}" placeholder="Ej. Comedor principal">
                        </div>
                        <div>
                            <label class="field-label">Señal Celular</label>
                            <input id="dos-cell-signal" type="text" value="${escapeHtml(c.cell_signal)}" placeholder="Buena señal / Requiere Wi-Fi">
                        </div>
                        <div>
                            <label class="field-label">Horarios de Resurtido Autorizados</label>
                            <input id="dos-restock-window" type="text" value="${escapeHtml(c.restock_window)}">
                        </div>
                    </div>
                    <div class="grid-2" style="gap:12px; margin-bottom:16px;">
                        <div>
                            <label class="field-label">Contacto Caseta / Vigilancia</label>
                            <input id="dos-gate-contact" type="text" value="${escapeHtml(c.gate_contact)}">
                        </div>
                        <div>
                            <label class="field-label">Estacionamiento y Uso de Diablito</label>
                            <input id="dos-cart-parking" type="text" value="${escapeHtml(c.cart_parking)}">
                        </div>
                    </div>

                    <div class="p-chk-grid" style="margin-bottom:14px;">
                        <label class="p-chk-tile"><input id="dos-tech-roof" type="checkbox" ${c.tech_roof ? 'checked' : ''}><span>Bajo techo, ventilado y piso nivelado</span></label>
                        <label class="p-chk-tile"><input id="dos-tech-space" type="checkbox" ${c.tech_space ? 'checked' : ''}><span>Espacio frontal libre para puerta 90°</span></label>
                        <label class="p-chk-tile"><input id="dos-tech-110v" type="checkbox" ${c.tech_110v ? 'checked' : ''}><span>Toma 110V–120V con tierra física &lt;1.5m</span></label>
                        <label class="p-chk-tile"><input id="dos-tech-247" type="checkbox" ${c.tech_247 ? 'checked' : ''}><span>Energía eléctrica continua 24/7</span></label>
                        <label class="p-chk-tile"><input id="dos-acc-ine" type="checkbox" ${c.acc_ine ? 'checked' : ''}><span>Piden INE para ingreso</span></label>
                        <label class="p-chk-tile"><input id="dos-acc-imss" type="checkbox" ${c.acc_imss ? 'checked' : ''}><span>Piden alta IMSS / SUA</span></label>
                        <label class="p-chk-tile"><input id="dos-epp-botas" type="checkbox" ${c.epp_botas ? 'checked' : ''}><span>EPP: Botas con casquillo</span></label>
                        <label class="p-chk-tile"><input id="dos-epp-chaleco" type="checkbox" ${c.epp_chaleco ? 'checked' : ''}><span>EPP: Chaleco reflejante</span></label>
                    </div>
                    <div>
                        <label class="field-label">Notas Técnicas</label>
                        <textarea id="dos-tech-notes" style="min-height:68px;">${escapeHtml(c.tech_notes)}</textarea>
                    </div>
                </div>
            `;
        } else if (activeDossierTab === 'legal') {
            const endCalc = c.contract_end_date || calcContractEndDate(c.contract_start_date, c.contract_term_months || 12);
            const daysLeft = endCalc ? daysBetween(todayIso(), endCalc) : null;
            const renewalBadge = daysLeft === null
                ? '<span class="p-badge p-badge-slate">Sin fecha fin</span>'
                : (daysLeft <= 30
                    ? `<span class="p-badge p-badge-red">Vence en ${daysLeft}d</span>`
                    : (daysLeft <= 60
                        ? `<span class="p-badge p-badge-amber">Renovar pronto (${daysLeft}d)</span>`
                        : `<span class="p-badge p-badge-emerald">Vigente (${daysLeft}d)</span>`));

            const docs = c.vault_docs || {};
            const vaultRows = VAULT_DOC_TYPES.map(dt => {
                const fileObj = docs[dt.key];
                const isCheck = dt.kycFlag ? Boolean(c[dt.kycFlag]) : false;
                const statusBadge = fileObj
                    ? '<span class="p-badge p-badge-emerald">Archivo Cargado</span>'
                    : (isCheck ? '<span class="p-badge p-badge-cobalt">Confirmado (sin archivo)</span>' : '<span class="p-badge p-badge-slate">Pendiente</span>');
                return `
                    <tr>
                        <td><strong>${escapeHtml(dt.label)}</strong> ${dt.required ? '<span style="color:#ef4444;">*</span>' : ''}</td>
                        <td>${statusBadge}</td>
                        <td>${fileObj ? escapeHtml(fileObj.name) : '—'}</td>
                        <td>${fileObj ? formatShortDate(fileObj.uploaded_at) : '—'}</td>
                        <td>
                            <div style="display:flex; gap:6px; align-items:center;">
                                <label class="p-btn p-btn-xs p-btn-primary" style="cursor:pointer; margin:0;">
                                    Subir
                                    <input type="file" accept=".pdf,image/*" style="display:none;" onchange="handleVaultFileUpload('${c.id}','${dt.key}',this)">
                                </label>
                                ${fileObj ? `<button type="button" class="p-btn p-btn-xs" onclick="previewVaultDoc('${c.id}','${dt.key}')">Ver</button>` : ''}
                                ${fileObj ? `<button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="downloadVaultDoc('${c.id}','${dt.key}')">Descargar</button>` : ''}
                                ${fileObj ? `<button type="button" class="p-btn p-btn-xs p-btn-danger" onclick="removeVaultDoc('${c.id}','${dt.key}')">Quitar</button>` : ''}
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');

            bodyHtml = `
                <div class="p-card" style="margin-bottom:16px;">
                    <div class="p-section-head">
                        <span class="p-section-title">Datos Fiscales y Vigencia Contractual (Renta Cero)</span>
                        ${renewalBadge}
                    </div>
                    <div class="grid-3" style="gap:12px; margin-bottom:12px;">
                        <div><label class="field-label">Razón Social</label><input id="dos-legal-name" type="text" value="${escapeHtml(c.legal_name)}"></div>
                        <div><label class="field-label">RFC</label><input id="dos-rfc" type="text" value="${escapeHtml(c.rfc)}" style="text-transform:uppercase;"></div>
                        <div><label class="field-label">Contacto Jurídico / Compras</label><input id="dos-legal-contact" type="text" value="${escapeHtml(c.legal_contact)}"></div>
                    </div>
                    <div class="grid-4" style="gap:12px;">
                        <div>
                            <label class="field-label">Estatus del Contrato</label>
                            <select id="dos-contract-status">
                                ${['Pendiente de solicitar documentos', 'Documentos en revisión', 'Borrador enviado al cliente', 'Firmado y archivado'].map(o => `<option value="${o}" ${c.contract_status === o ? 'selected' : ''}>${o}</option>`).join('')}
                            </select>
                        </div>
                        <div>
                            <label class="field-label">Inicio de Vigencia</label>
                            <input id="dos-contract-start" type="date" value="${escapeHtml(c.contract_start_date || '')}">
                        </div>
                        <div>
                            <label class="field-label">Plazo (meses)</label>
                            <input id="dos-contract-term" type="number" min="1" value="${c.contract_term_months || 12}">
                        </div>
                        <div style="display:flex; align-items:flex-end;">
                            <label class="p-chk-tile" style="width:100%;"><input id="dos-contract-signed" type="checkbox" ${c.contract_signed ? 'checked' : ''}><span>Contrato Firmado</span></label>
                        </div>
                    </div>
                </div>

                <div class="p-card">
                    <div class="p-section-head">
                        <div>
                            <span class="p-section-title">Bóveda Documental del Cliente (PDF / Imágenes)</span>
                            <div class="p-section-sub">Fotos se comprimen automáticamente; PDFs hasta 1.5 MB directo en expediente.</div>
                        </div>
                        <div style="display:flex; gap:8px; flex-wrap:wrap;">
                            <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="sendKycRequestWhatsApp('${c.id}')">Solicitar Docs por WA</button>
                            <button type="button" class="p-btn p-btn-xs" onclick="copyKycRequestWhatsApp('${c.id}')">Copiar WA</button>
                        </div>
                    </div>
                    <div class="p-table-wrap">
                        <table class="p-table">
                            <thead>
                                <tr>
                                    <th>Documento</th>
                                    <th>Estado</th>
                                    <th>Archivo</th>
                                    <th>Fecha</th>
                                    <th>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>${vaultRows}</tbody>
                        </table>
                    </div>
                </div>
            `;
        } else if (activeDossierTab === 'activos') {
            const clientAssets = allAssetsLeasing.filter(a => {
                const ac = (a.assigned_client || '').toLowerCase();
                const cn = (c.company_name || '').toLowerCase();
                const ids = (c.machine_ids || '').toLowerCase();
                return (cn && ac.includes(cn)) || (ids && ids.includes((a.id || '').toLowerCase()));
            });
            const availAssets = allAssetsLeasing.filter(a => ['recibida', 'disponible', 'almacen'].includes((a.status || '').toLowerCase()));
            const mStr = currentMonthIso();
            const scLog = getClientScreenStatus(c, mStr);

            bodyHtml = `
                <div class="p-card" style="margin-bottom:16px;">
                    <div class="p-section-head">
                        <div>
                            <span class="p-section-title">Máquinas Asignadas a ${escapeHtml(c.company_name)}</span>
                            <div class="p-section-sub">Custodia comercial en sitio (registro de serie, modelo y fecha de colocación).</div>
                        </div>
                        <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openAssetEditorModal('', '${escapeHtml(c.company_name)}')">+ Asignar / Registrar Máquina</button>
                    </div>
                    <div style="margin-bottom:12px;">
                        <label class="field-label">IDs / Números de Serie en Ficha (referencia rápida)</label>
                        <input id="dos-machine-ids" type="text" value="${escapeHtml(c.machine_ids)}" placeholder="Ej. VM-AS-01">
                    </div>
                    ${clientAssets.length ? `
                        <div class="p-table-wrap">
                            <table class="p-table">
                                <thead><tr><th>ID Activo</th><th>Modelo</th><th>Serie</th><th>Estatus</th><th>Ubicación</th><th>Colocación</th></tr></thead>
                                <tbody>
                                    ${clientAssets.map(a => `
                                        <tr>
                                            <td><strong>${escapeHtml(a.id)}</strong></td>
                                            <td>${escapeHtml(a.model || 'AMS LTC39')}</td>
                                            <td>${escapeHtml(a.serial_number || '—')}</td>
                                            <td><span class="p-badge p-badge-emerald">${escapeHtml(a.status)}</span></td>
                                            <td>${escapeHtml(a.location || '—')}</td>
                                            <td>${formatShortDate(a.assignment_date)}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    ` : `<div style="font-size:0.82rem; color:var(--p-muted);">No hay máquinas ligadas en <code>assets_leasing</code> aún. Hay <strong>${availAssets.length}</strong> disponibles en almacén.</div>`}
                </div>

                <div class="p-card">
                    <div class="p-section-head">
                        <div>
                            <span class="p-section-title">Control de Pantalla Digital y Comunicado Mensual (${mStr})</span>
                            <div class="p-section-sub">Pantalla superior donde Snackeando proyectará pauta publicitaria y 1 comunicado interno mensual del cliente.</div>
                        </div>
                    </div>
                    <div class="grid-3" style="gap:12px; margin-bottom:12px;">
                        <div>
                            <label class="field-label">Estatus Comunicado del Mes (${mStr})</label>
                            <select id="dos-screen-month-status">
                                ${['Pendiente', 'Solicitado a RH', 'Publicado', 'Sin comunicado este mes'].map(o => `<option value="${o}" ${scLog.status === o ? 'selected' : ''}>${o}</option>`).join('')}
                            </select>
                        </div>
                        <div>
                            <label class="field-label">Tema / Campaña del Comunicado RH</label>
                            <input id="dos-screen-month-topic" type="text" value="${escapeHtml(scLog.topic)}" placeholder="Ej. Posada / Seguridad Industrial / Vacaciones">
                        </div>
                        <div>
                            <label class="field-label">Contacto Comunicación Interna</label>
                            <input id="dos-screen-contact" type="text" value="${escapeHtml(c.screen_contact)}">
                        </div>
                    </div>
                    <div class="grid-2" style="gap:12px;">
                        <div><label class="field-label">Mensaje Base en Pantalla</label><input id="dos-screen-msg" type="text" value="${escapeHtml(c.screen_msg)}"></div>
                        <div><label class="field-label">Restricciones de Pauta</label><input id="dos-screen-restrictions" type="text" value="${escapeHtml(c.screen_restrictions)}"></div>
                    </div>
                </div>
            `;
        }

        container.innerHTML = header + bodyHtml;
    }

    function readDossierUpdatesIntoRecord(c) {
        const g = (id) => {
            const el = document.getElementById(id);
            return el ? el.value.trim() : undefined;
        };
        const k = (id) => {
            const el = document.getElementById(id);
            return el ? Boolean(el.checked) : undefined;
        };

        const patch = { ...c, updated_at: new Date().toISOString() };
        const mapVal = {
            company_name: g('dos-company-name'),
            classification: g('dos-classification'),
            stage: g('dos-stage'),
            sales_rep: g('dos-sales-rep'),
            municipality: g('dos-municipality'),
            address: g('dos-address'),
            contact_name: g('dos-contact-name'),
            contact_role: g('dos-contact-role'),
            contact_phone: g('dos-contact-phone'),
            contact_email: g('dos-contact-email'),
            next_action: g('dos-next-action'),
            next_action_date: g('dos-next-action-date'),
            handoff_notes: g('dos-handoff-notes'),
            shifts: g('dos-shifts'),
            payday: g('dos-payday'),
            payment_pref: g('dos-payment-pref'),
            spot_area: g('dos-spot-area'),
            cell_signal: g('dos-cell-signal'),
            restock_window: g('dos-restock-window'),
            gate_contact: g('dos-gate-contact'),
            cart_parking: g('dos-cart-parking'),
            tech_notes: g('dos-tech-notes'),
            legal_name: g('dos-legal-name'),
            legal_contact: g('dos-legal-contact'),
            contract_status: g('dos-contract-status'),
            contract_start_date: g('dos-contract-start'),
            machine_ids: g('dos-machine-ids'),
            screen_contact: g('dos-screen-contact'),
            screen_msg: g('dos-screen-msg'),
            screen_restrictions: g('dos-screen-restrictions')
        };

        Object.entries(mapVal).forEach(([field, val]) => {
            if (val !== undefined) patch[field] = val;
        });

        const hc = g('dos-headcount');
        if (hc !== undefined) patch.headcount = parseInt(hc, 10) || 0;
        const pm = g('dos-planned-machines');
        if (pm !== undefined) patch.planned_machines = Math.max(0, parseInt(pm, 10) || 0);
        const rfc = g('dos-rfc');
        if (rfc !== undefined) patch.rfc = rfc.toUpperCase();
        const term = g('dos-contract-term');
        if (term !== undefined) patch.contract_term_months = parseInt(term, 10) || 12;
        if (patch.contract_start_date) {
            patch.contract_end_date = calcContractEndDate(patch.contract_start_date, patch.contract_term_months || 12);
        }

        const boolFields = {
            tech_roof: k('dos-tech-roof'),
            tech_space: k('dos-tech-space'),
            tech_110v: k('dos-tech-110v'),
            tech_247: k('dos-tech-247'),
            acc_ine: k('dos-acc-ine'),
            acc_imss: k('dos-acc-imss'),
            epp_botas: k('dos-epp-botas'),
            epp_chaleco: k('dos-epp-chaleco'),
            contract_signed: k('dos-contract-signed')
        };
        Object.entries(boolFields).forEach(([field, val]) => {
            if (val !== undefined) patch[field] = val;
        });

        const mStatus = g('dos-screen-month-status');
        const mTopic = g('dos-screen-month-topic');
        if (mStatus !== undefined) {
            const m = currentMonthIso();
            const logs = Array.isArray(patch.screen_monthly_log) ? [...patch.screen_monthly_log] : [];
            const idx = logs.findIndex(x => x.month === m);
            const entry = { month: m, status: mStatus, topic: mTopic || '', updated_at: new Date().toISOString() };
            if (idx >= 0) logs[idx] = entry;
            else logs.unshift(entry);
            patch.screen_monthly_log = logs;
        }

        return normalizeClientRecord(patch);
    }

    window.saveCurrentDossier = async function () {
        const c = allB2bClients.find(x => x.id === activeDossierId);
        if (!c) return;
        const updated = readDossierUpdatesIntoRecord(c);
        if (!updated.company_name) {
            alert('El Nombre Comercial de la empresa es obligatorio.');
            return;
        }
        const dup = findDuplicateClient(updated.company_name, updated.rfc, updated.id);
        if (dup) {
            if (!confirm(`Ya existe una cuenta similar ("${dup.company_name}"). ¿Deseas guardar de todos modos?`)) return;
        }
        try {
            await persistClientRecord(updated);
            showToast(`Expediente "${updated.company_name}" guardado (${updated.completion_pct}%).`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al guardar expediente: ' + (err.message || err));
        }
    };

    window.appendDossierTouch = async function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const type = document.getElementById('dos-log-type')?.value || 'Nota';
        const note = (document.getElementById('dos-log-note')?.value || '').trim();
        const nextDate = document.getElementById('dos-log-nextdate')?.value || '';
        if (!note) {
            alert('Escribe una nota breve antes de registrar el toque.');
            return;
        }
        const updated = readDossierUpdatesIntoRecord(c);
        if (nextDate) updated.next_action_date = nextDate;
        addActivityEntry(updated, type, note);
        try {
            await persistClientRecord(updated);
            showToast('Toque registrado en bitácora.');
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al guardar bitácora: ' + (err.message || err));
        }
    };

    window.downloadClientPdfFromPulso = function (clientId) {
        if (typeof renderClientExecutiveSheet === 'function' && typeof downloadClientSheetPdf === 'function') {
            renderClientExecutiveSheet(clientId);
            setTimeout(() => downloadClientSheetPdf(), 180);
        }
    };

    // Quick Touch Modal (from Agenda or Kanban)
    let quickTouchClientId = null;
    window.openQuickTouchModal = function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        quickTouchClientId = clientId;
        const st = canonicalStage(c.stage, c.classification);
        const def = STAGE_DEFAULTS[st] || { action: 'Seguimiento comercial', days: 3 };
        const today = todayIso();

        document.getElementById('qt-company-label').innerText = c.company_name || 'Cuenta B2B';
        document.getElementById('qt-note').value = '';
        const stSel = document.getElementById('qt-stage');
        if (stSel) stSel.value = st;

        const suggestedAct = (CLOSING_STAGES.has(st) && (!c.next_action || isStaleStage1Action(c.next_action)))
            ? def.action
            : (c.next_action || def.action || '');
        const suggestedDate = (!c.next_action_date || c.next_action_date < today)
            ? addDaysIso(def.days || 3)
            : c.next_action_date;

        document.getElementById('qt-next-action').value = suggestedAct;
        const dtInput = document.getElementById('qt-next-date');
        dtInput.value = suggestedDate;
        dtInput.disabled = false;
        const clr = document.getElementById('qt-clear-date');
        if (clr) clr.checked = false;

        document.getElementById('modal-quick-touch').classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    };

    window.onQuickTouchStageChange = function () {
        const st = document.getElementById('qt-stage')?.value;
        if (!st) return;
        const def = getStageDefaultFollowup(st);
        const dtInput = document.getElementById('qt-next-date');
        const actInput = document.getElementById('qt-next-action');
        const clr = document.getElementById('qt-clear-date');
        const noDateNeeded = st === 'Máquina Colocada · Onboarding' || st === 'Pausado / Descartado';
        if (actInput) actInput.value = def.next_action;
        if (clr) clr.checked = noDateNeeded;
        if (dtInput) {
            dtInput.disabled = noDateNeeded;
            dtInput.value = noDateNeeded ? '' : def.next_action_date;
        }
    };

    window.onQuickTouchClearToggle = function () {
        const clr = document.getElementById('qt-clear-date');
        const dtInput = document.getElementById('qt-next-date');
        const actInput = document.getElementById('qt-next-action');
        if (!clr || !dtInput) return;
        if (clr.checked) {
            dtInput.value = '';
            dtInput.disabled = true;
            if (actInput && !actInput.value.trim()) actInput.value = 'En espera de respuesta del cliente';
        } else {
            dtInput.disabled = false;
            if (!dtInput.value) dtInput.value = addDaysIso(3);
        }
    };

    window.closeQuickTouchModal = function () {
        document.getElementById('modal-quick-touch').classList.add('hidden');
    };

    window.saveQuickTouchModal = async function (e) {
        e.preventDefault();
        const c = allB2bClients.find(x => x.id === quickTouchClientId);
        if (!c) return;
        const prevStage = canonicalStage(c.stage, c.classification);
        const type = document.getElementById('qt-type').value;
        const newStage = document.getElementById('qt-stage')?.value || prevStage;
        const isPlaced = newStage === 'Máquina Colocada · Onboarding';
        if (newStage !== prevStage && isPlaced && !canMoveToPlaced(c)) {
            if (currentUserRole !== 'Administrador') {
                alert('Candado obligatorio: para pasar a Cartera Activa / Colocada requiere Contrato Firmado y máquina asignada en el Centro de Cierre.');
            } else {
                showToast('Abre el Centro de Cierre para generar/cargar contrato firmado y asignar máquina (o aplicar excepción).');
            }
            window.closeQuickTouchModal();
            window.openContractClosureModal(c.id);
            return;
        }
        const note = document.getElementById('qt-note').value.trim();
        const nextAct = document.getElementById('qt-next-action').value.trim();
        const clearDate = Boolean(document.getElementById('qt-clear-date')?.checked);
        const nextDt = clearDate ? '' : document.getElementById('qt-next-date').value;
        const isPaused = newStage === 'Pausado / Descartado';

        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            stage: newStage,
            classification: isPlaced ? 'Cliente Contratado' : 'Lead por Contratar',
            machine_status: isPlaced ? 'Colocada en sitio · Por coordinar arranque' : (c.machine_status || 'En prospección / Sin máquina aún'),
            next_action: (isPlaced || isPaused) ? '' : (nextAct || (clearDate ? 'En espera de respuesta del cliente' : c.next_action)),
            next_action_date: (isPlaced || isPaused || clearDate) ? '' : (nextDt || addDaysIso(3))
        });
        const stageTag = newStage !== prevStage ? ` [Etapa → ${STAGE_SHORT[newStage] || newStage}]` : '';
        addActivityEntry(updated, type, `${note || `Seguimiento: ${updated.next_action || type}`}${stageTag}`);
        try {
            await persistClientRecord(updated);
            window.closeQuickTouchModal();
            showToast(`Toque guardado para "${updated.company_name}".`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al guardar toque: ' + (err.message || err));
        }
    };

    // ------------------------------------------------------------------
    // 6. IMPORTADOR MASIVO DE PROSPECTOS (EXCEL / CSV + LERMA/OCOYOACAC)
    // ------------------------------------------------------------------
    window.openProspectImporterModal = function () {
        importPreviewRows = [];
        document.getElementById('imp-preview-wrap').innerHTML = '<div style="font-size:0.82rem; color:var(--p-muted); padding:14px 0;">Haz clic en "Cargar Base 45 Empresas Lerma/Ocoyoacac" o selecciona un archivo Excel (.xlsx) / CSV.</div>';
        document.getElementById('imp-btn-commit').disabled = true;
        document.getElementById('imp-rep-select').value = (currentAdmin && currentAdmin.username) || 'Eduardo';
        document.getElementById('modal-import-leads').classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    };

    window.closeProspectImporterModal = function () {
        document.getElementById('modal-import-leads').classList.add('hidden');
    };

    window.loadLermaOcoyoacacJson = async function () {
        try {
            const resp = await fetch('./leads_base_lerma_ocoyoacac.json?v=' + Date.now());
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            const data = await resp.json();
            prepareImportPreview(data.map(r => ({
                company_name: r.company_name,
                municipality: r.municipality,
                address: r.address,
                contact_phone: r.contact_phone,
                contact_email: r.extracted_email || '',
                contact_email_web: r.contact_email_web || '',
                sector: r.sector || '',
                industrial_park: r.industrial_park || '',
                tier: r.tier || '',
                headcount: r.estimated_headcount || 150,
                handoff_notes: r.notes || '',
                source_origin: 'Base Lerma/Ocoyoacac'
            })));
        } catch (err) {
            alert('No se pudo cargar la base pre-construida: ' + err.message);
        }
    };

    window.handleProspectExcelUpload = async function (input) {
        const file = input.files && input.files[0];
        if (!file || typeof XLSX === 'undefined') return;
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
        const mapped = rows.map(row => {
            const pick = (...keys) => {
                for (const k of keys) {
                    const matchKey = Object.keys(row).find(rk => rk.toLowerCase().includes(k));
                    if (matchKey && String(row[matchKey]).trim()) return String(row[matchKey]).trim();
                }
                return '';
            };
            const mailRaw = pick('correo', 'email', 'mail');
            const mMatch = mailRaw.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
            return {
                company_name: pick('empresa', 'compa', 'razon', 'nombre'),
                municipality: pick('municipio', 'ciudad', 'zona'),
                address: pick('direc', 'domicilio'),
                contact_phone: pick('tel', 'cel', 'what'),
                contact_email: mMatch ? mMatch[0] : '',
                contact_email_web: mailRaw,
                sector: pick('giro', 'sector'),
                headcount: parseInt(pick('emplead', 'plantilla', 'headcount'), 10) || 150,
                handoff_notes: pick('nota', 'enfoque', 'coment'),
                source_origin: `Importado (${file.name})`
            };
        }).filter(x => x.company_name);
        prepareImportPreview(mapped);
    };

    function prepareImportPreview(rows) {
        importPreviewRows = rows.map((r, i) => {
            const dup = findDuplicateClient(r.company_name, '', null);
            return { ...r, _idx: i, _isDup: Boolean(dup), _checked: !dup };
        });

        const newCount = importPreviewRows.filter(x => !x._isDup).length;
        const dupCount = importPreviewRows.length - newCount;

        document.getElementById('imp-preview-wrap').innerHTML = `
            <div style="display:flex; gap:10px; align-items:center; margin-bottom:10px; font-size:0.8rem;">
                <span class="p-badge p-badge-emerald">${newCount} nuevas por importar</span>
                <span class="p-badge p-badge-amber">${dupCount} duplicadas omitidas por defecto</span>
            </div>
            <div class="p-table-wrap" style="max-height:280px; overflow-y:auto;">
                <table class="p-table">
                    <thead><tr><th>Sel</th><th>Empresa</th><th>Municipio</th><th>Teléfono</th><th>Estado</th></tr></thead>
                    <tbody>
                        ${importPreviewRows.map((r, i) => `
                            <tr>
                                <td><input type="checkbox" ${r._checked ? 'checked' : ''} onchange="toggleImportRow(${i},this.checked)" style="width:15px;height:15px;"></td>
                                <td><strong>${escapeHtml(r.company_name)}</strong></td>
                                <td>${escapeHtml(r.municipality || '—')}</td>
                                <td>${escapeHtml(r.contact_phone || '—')}</td>
                                <td>${r._isDup ? '<span class="p-badge p-badge-amber">Ya existe</span>' : '<span class="p-badge p-badge-emerald">Nuevo</span>'}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
        document.getElementById('imp-btn-commit').disabled = newCount === 0;
    }

    window.toggleImportRow = function (idx, checked) {
        if (importPreviewRows[idx]) importPreviewRows[idx]._checked = checked;
        const selCount = importPreviewRows.filter(x => x._checked).length;
        document.getElementById('imp-btn-commit').disabled = selCount === 0;
    };

    window.commitProspectImport = async function () {
        const selected = importPreviewRows.filter(x => x._checked);
        if (!selected.length) return;
        const rep = document.getElementById('imp-rep-select').value.trim() || 'Equipo Comercial';
        const btn = document.getElementById('imp-btn-commit');
        btn.disabled = true;
        btn.innerText = `Importando ${selected.length}...`;

        const nowIso = new Date().toISOString();
        const nextDt = addDaysIso(2);
        const records = selected.map(r => normalizeClientRecord({
            id: genUuid(),
            created_at: nowIso,
            updated_at: nowIso,
            company_name: r.company_name,
            municipality: r.municipality,
            address: r.address,
            contact_phone: r.contact_phone,
            contact_email: r.contact_email,
            contact_email_web: r.contact_email_web,
            sector: r.sector,
            industrial_park: r.industrial_park,
            tier: r.tier,
            headcount: r.headcount || 150,
            handoff_notes: r.handoff_notes,
            classification: 'Lead por Contratar',
            stage: 'Prospección Inicial',
            sales_rep: rep,
            machine_status: 'En prospección / Sin máquina aún',
            commercial_scheme: 'Renta Cero ($0 MXN) · Comodato Integral',
            next_action: 'Primer contacto y envío de Kit Comercial RH',
            next_action_date: nextDt,
            source_origin: r.source_origin || 'Importación Base',
            activity_log: [{
                id: genUuid(),
                ts: nowIso,
                type: 'Alta',
                note: `Importado desde ${r.source_origin || 'Base'} y asignado a ${rep}.`,
                author: (currentAdmin && currentAdmin.username) || 'Sistema'
            }]
        }));

        try {
            if (sb && dbReady) {
                const payloads = records.map(rec => ({
                    id: rec.id,
                    updated_at: rec.updated_at,
                    company_name: rec.company_name,
                    legal_name: rec.legal_name,
                    rfc: rec.rfc,
                    classification: rec.classification,
                    stage: rec.stage,
                    sales_rep: rec.sales_rep,
                    contact_name: rec.contact_name,
                    contact_role: rec.contact_role,
                    contact_phone: rec.contact_phone,
                    contact_email: rec.contact_email,
                    municipality: rec.municipality,
                    address: rec.address,
                    machine_ids: rec.machine_ids,
                    headcount: rec.headcount,
                    completion_pct: rec.completion_pct,
                    questionnaire: rec
                }));
                const { error } = await sb.from('snackeando_b2b_clients').insert(payloads);
                if (error) throw error;
            }
            allB2bClients = [...records, ...allB2bClients];
            localStorage.setItem('snackeando_b2b_clients_local', JSON.stringify(allB2bClients));
            window.closeProspectImporterModal();
            showToast(`${records.length} empresas importadas al Embudo (${rep}).`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error al importar lote: ' + (err.message || err));
        } finally {
            btn.disabled = false;
            btn.innerText = 'Importar Seleccionados';
        }
    };

    // ------------------------------------------------------------------
    // 7. BLOQUE 3 — CARTERA ACTIVA, KIT INTEGRADO, BÓVEDA Y ACTIVOS
    // ------------------------------------------------------------------
    function renderPortfolioView() {
        const container = document.getElementById('pview-cartera');
        if (!container) return;

        const placed = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding');
        const mStr = currentMonthIso();

        container.innerHTML = `
            <div class="p-card">
                <div class="p-section-head">
                    <div>
                        <span class="p-section-title">Cartera de Clientes Activos (Máquinas Colocadas)</span>
                        <div class="p-section-sub">Control comercial post-colocación: contratos a 12 meses, bóveda KYC y comunicado mensual en pantalla.</div>
                    </div>
                    <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="createNewPulsoLead('Cliente Contratado')">+ Alta Cliente Colocado</button>
                </div>

                ${placed.length === 0 ? `<div style="padding:28px; text-align:center; color:var(--p-muted);">Aún no hay clientes marcados en etapa Colocada / Activa.</div>` : `
                    <div class="p-table-wrap">
                        <table class="p-table">
                            <thead>
                                <tr>
                                    <th>Empresa</th>
                                    <th>Contacto</th>
                                    <th>Municipio</th>
                                    <th>Contrato / Renovación</th>
                                    <th>Bóveda KYC</th>
                                    <th>Pantalla (${mStr})</th>
                                    <th>Máquinas</th>
                                    <th>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${placed.map(c => {
                                    const kyc = getClientVaultCount(c);
                                    const endDt = c.contract_end_date || calcContractEndDate(c.contract_start_date, c.contract_term_months || 12);
                                    const daysLeft = endDt ? daysBetween(todayIso(), endDt) : null;
                                    const contractTxt = c.contract_signed
                                        ? (daysLeft !== null ? `Firmado · ${daysLeft}d` : 'Firmado')
                                        : 'Pendiente firma';
                                    const sc = getClientScreenStatus(c, mStr);
                                    const mCount = allAssetsLeasing.filter(a => (a.assigned_client || '').toLowerCase().includes((c.company_name || '___').toLowerCase())).length;
                                    return `
                                        <tr>
                                            <td><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openAccountDossier('${c.id}')">${escapeHtml(c.company_name)}</strong></td>
                                            <td>${escapeHtml(c.contact_name || '—')}</td>
                                            <td>${escapeHtml(c.municipality || '—')}</td>
                                            <td><span class="p-badge ${c.contract_signed ? 'p-badge-emerald' : 'p-badge-amber'}">${escapeHtml(contractTxt)}</span></td>
                                            <td><strong>${kyc}/4</strong> (${c.completion_pct}%)</td>
                                            <td><span class="p-badge ${sc.status === 'Publicado' ? 'p-badge-emerald' : 'p-badge-cobalt'}">${escapeHtml(sc.status)}</span></td>
                                            <td>${escapeHtml(c.machine_ids || (mCount ? `${mCount} asignada(s)` : 'Por asignar'))}</td>
                                            <td>
                                                <div style="display:flex;gap:5px;">
                                                    <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openAccountDossier('${c.id}','activos')">Activos</button>
                                                    <button type="button" class="p-btn p-btn-xs" onclick="openContractClosureModal('${c.id}')">Contrato / Bóveda</button>
                                                    <button type="button" class="p-btn p-btn-xs" onclick="openShareClientModal('${c.id}')">Liga</button>
                                                    ${currentUserRole === 'Administrador' ? `<button type="button" class="p-btn p-btn-xs" title="Regresar a Embudo (Solo Admin)" onclick="returnClientToFunnel('${c.id}')">↩ Embudo</button>` : ''}
                                                </div>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                `}
            </div>
        `;
    }

    function renderKitModuleView() {
        const container = document.getElementById('pview-kit');
        if (!container) return;

        const opts = allB2bClients.map(c => `<option value="${c.id}">${escapeHtml(c.company_name)} — ${escapeHtml(c.contact_email || 'sin correo')}</option>`).join('');
        container.innerHTML = `
            <div style="display:grid; grid-template-columns:1.1fr 1fr; gap:16px;" class="p-dossier-grid">
                <div class="p-card">
                    <h3 style="font-size:1rem; font-weight:800; margin-bottom:6px;">Kit Comercial de Prospección RH (Zoho Mail)</h3>
                    <p style="font-size:0.8rem; color:var(--p-muted); margin-bottom:14px;">Selecciona un lead para prellenar sus datos y al enviarlo por Zoho Mail o copiarlo se registrará automáticamente en su bitácora + seguimiento en 48 horas.</p>
                    <div style="margin-bottom:12px;">
                        <label class="field-label">Vincular a Cuenta / Lead (Auto-bitácora)</label>
                        <select id="pkit-client-select" onchange="onPulsoKitSelect(this.value)">
                            <option value="">-- Correo libre sin vincular --</option>
                            ${opts}
                        </select>
                    </div>
                    <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:16px;">
                        <button type="button" class="p-btn p-btn-primary" onclick="launchPulsoKitModal()">Abrir Redactor Ejecutivo y Enviar por Zoho Mail</button>
                    </div>

                    <div style="border-top:1px solid var(--p-border); padding-top:14px;">
                        <strong style="font-size:0.8rem; display:block; margin-bottom:8px;">Materiales Oficiales del Kit:</strong>
                        <div style="display:flex; gap:8px; flex-wrap:wrap;">
                            <a href="https://snackeando.org/kit-comercial/" target="_blank" class="p-btn p-btn-xs p-btn-emerald">🌐 Portada Web Kit</a>
                            <a href="../kit-comercial/Video_Promo_Snackeando.mp4" download class="p-btn p-btn-xs">🎬 Video Promo (MP4)</a>
                            <a href="../kit-comercial/Triptico_Empresarial_Snackeando.pdf" download class="p-btn p-btn-xs">📄 Tríptico Empresarial</a>
                            <a href="../kit-comercial/Comparativo_Precios_Snackeando_vs_OXXO_y_AutoVend.pdf" download class="p-btn p-btn-xs">📊 Comparativo 37 Precios (-42%/-48%)</a>
                        </div>
                    </div>
                </div>

                <div class="p-card">
                    <h3 style="font-size:1rem; font-weight:800; margin-bottom:8px;">Puntos Clave del Pitch Comercial</h3>
                    <ul style="font-size:0.82rem; color:var(--p-text-secondary); padding-left:18px; display:flex; flex-direction:column; gap:8px;">
                        <li><strong>Renta Cero ($0 MXN):</strong> Cero renta por el espacio, cero costos de instalación, mantenimiento o resurtido.</li>
                        <li><strong>Ahorro Comprobado:</strong> Productos líderes promedio <strong>-42% abajo de OXXO</strong> y <strong>-48% abajo de Auto Vend</strong>.</li>
                        <li><strong>Pantalla Digital Integrada:</strong> Snackeando proyecta pauta publicitaria y ofrece <strong>1 comunicado interno mensual</strong> sin costo para RH de la empresa contratante.</li>
                        <li><strong>Cero Carga Operativa:</strong> Telemetría en tiempo real y atención directa al colaborador vía QR en la máquina.</li>
                        <li><strong>Contacto Ventas Oficial:</strong> <code>ventas@snackeando.org</code> · Tel/WA <code>56 6693 9090</code>.</li>
                    </ul>
                </div>
            </div>
        `;
    }

    window.onPulsoKitSelect = function (cid) {
        kitMailCurrentClientId = cid || null;
    };

    window.launchPulsoKitModal = function () {
        const cid = document.getElementById('pkit-client-select')?.value || '';
        kitMailCurrentClientId = cid || null;
        if (typeof openShareKitMailModal === 'function') {
            openShareKitMailModal(cid || null);
        }
    };

    // Hook kit mail tracking so whenever user opens Zoho/Mailto/Copies from Kit Modal we log it
    window.trackKitMailSent = async function (channelLabel, optionalClientId) {
        const targetId = optionalClientId || kitMailCurrentClientId || window._activeKitClientId;
        if (!targetId) return;
        const c = allB2bClients.find(x => x.id === targetId);
        if (!c) return;
        const to = document.getElementById('kit-mail-to')?.value || c.contact_email || 'prospecto';
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            next_action: c.next_action || 'Seguimiento 48h a Kit Comercial enviado por mail',
            next_action_date: c.next_action_date || addDaysIso(2)
        });
        addActivityEntry(updated, 'Correo Kit', `Kit Comercial enviado/preparado vía ${channelLabel} para ${to}.`);
        try {
            await persistClientRecord(updated);
            updateSidebarCounters();
        } catch (e) {}
    };

    // Bóveda Legal Global & Subida / Visor de Archivos
    function renderVaultGlobalView() {
        const container = document.getElementById('pview-boveda');
        if (!container) return;

        const targetClients = allB2bClients.filter(c => {
            const st = canonicalStage(c.stage, c.classification);
            return st === 'Contrato / KYC en Trámite' || st === 'Máquina Colocada · Onboarding' || getClientVaultCount(c) > 0;
        });
        const list = targetClients.length ? targetClients : allB2bClients.slice(0, 20);

        const iconFor = (c, dt) => {
            const docs = c.vault_docs || {};
            if (docs[dt.key]) return `<button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="previewVaultDoc('${c.id}','${dt.key}')">Archivo</button>`;
            if (dt.kycFlag && c[dt.kycFlag]) return '<span class="p-badge p-badge-cobalt">Check</span>';
            return '<span class="p-badge p-badge-slate">—</span>';
        };

        container.innerHTML = `
            <div class="p-card">
                <div class="p-section-head">
                    <div>
                        <span class="p-section-title">Bóveda Legal, Expedientes KYC y Contratos</span>
                        <div class="p-section-sub">Matriz de cumplimiento documental de cuentas en cierre o activas. Haz clic en cualquier cuenta para cargar o visualizar PDFs y fotografías.</div>
                    </div>
                </div>
                <div class="p-table-wrap">
                    <table class="p-table">
                        <thead>
                            <tr>
                                <th>Empresa</th>
                                <th>Etapa</th>
                                <th>CSF</th>
                                <th>Acta/Poder</th>
                                <th>INE</th>
                                <th>Domicilio</th>
                                <th>Contrato</th>
                                <th>Fotos 110V</th>
                                <th>Acción</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${list.length ? list.map(c => `
                                <tr>
                                    <td><strong style="cursor:pointer;color:var(--p-indigo);" onclick="openAccountDossier('${c.id}','legal')">${escapeHtml(c.company_name)}</strong></td>
                                    <td>${escapeHtml(STAGE_SHORT[canonicalStage(c.stage, c.classification)] || c.stage)}</td>
                                    <td>${iconFor(c, VAULT_DOC_TYPES[0])}</td>
                                    <td>${iconFor(c, VAULT_DOC_TYPES[1])}</td>
                                    <td>${iconFor(c, VAULT_DOC_TYPES[2])}</td>
                                    <td>${iconFor(c, VAULT_DOC_TYPES[3])}</td>
                                    <td>${iconFor(c, VAULT_DOC_TYPES[4])}</td>
                                    <td>${iconFor(c, VAULT_DOC_TYPES[6])}</td>
                                    <td><button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openAccountDossier('${c.id}','legal')">Gestionar</button></td>
                                </tr>
                            `).join('') : `<tr><td colspan="9" style="text-align:center; padding:26px; color:var(--p-muted);">Sin expedientes en bóveda aún.</td></tr>`}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }

    function compressImageToDataUrl(file) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                const maxDim = 1400;
                let w = img.width;
                let h = img.height;
                if (w > maxDim || h > maxDim) {
                    if (w >= h) { h = Math.round(h * maxDim / w); w = maxDim; }
                    else { w = Math.round(w * maxDim / h); h = maxDim; }
                }
                const cvs = document.createElement('canvas');
                cvs.width = w;
                cvs.height = h;
                cvs.getContext('2d').drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(url);
                resolve(cvs.toDataURL('image/jpeg', 0.78));
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')); };
            img.src = url;
        });
    }

    function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => resolve(fr.result);
            fr.onerror = () => reject(new Error('Error leyendo archivo'));
            fr.readAsDataURL(file);
        });
    }

    window.handleVaultFileUpload = async function (clientId, docKey, inputEl) {
        const file = inputEl.files && inputEl.files[0];
        if (!file) return;
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;

        try {
            let dataUrl = '';
            if (file.type.startsWith('image/')) {
                dataUrl = await compressImageToDataUrl(file);
            } else {
                if (file.size > 1572864) {
                    alert('El PDF supera 1.5 MB para guardarse en la ficha directa. Comprímelo por debajo de 1.5 MB antes de subirlo.');
                    return;
                }
                dataUrl = await readFileAsDataUrl(file);
            }

            const docs = { ...(c.vault_docs || {}) };
            docs[docKey] = {
                name: file.name,
                mime: file.type || 'application/octet-stream',
                size: file.size,
                uploaded_at: new Date().toISOString(),
                uploaded_by: (currentAdmin && currentAdmin.username) || 'Equipo',
                data_url: dataUrl
            };

            const dtMeta = VAULT_DOC_TYPES.find(t => t.key === docKey);
            const patch = { ...c, updated_at: new Date().toISOString(), vault_docs: docs };
            if (dtMeta && dtMeta.kycFlag) patch[dtMeta.kycFlag] = true;
            if (docKey === 'contrato') {
                patch.contract_signed = true;
                patch.contract_status = 'Firmado y archivado';
            }
            const updated = normalizeClientRecord(patch);
            addActivityEntry(updated, 'Bóveda', `Documento "${dtMeta ? dtMeta.label : docKey}" cargado (${file.name}).`);

            await persistClientRecord(updated);
            showToast(`Archivo "${file.name}" guardado en Bóveda.`);
            window.refreshPulsoIfReady();
            if (activeClosureClientId === clientId) {
                window.openContractClosureModal(clientId);
            }
        } catch (err) {
            alert('Error subiendo documento: ' + (err.message || err));
        }
    };

    window.previewVaultDoc = function (clientId, docKey) {
        const c = allB2bClients.find(x => x.id === clientId);
        const doc = c && c.vault_docs && c.vault_docs[docKey];
        if (!doc || !doc.data_url) return;
        document.getElementById('doc-preview-title').innerText = `${c.company_name} · ${doc.name}`;
        const body = document.getElementById('doc-preview-body');
        if ((doc.mime || '').startsWith('image/') || doc.data_url.startsWith('data:image/')) {
            body.innerHTML = `<img src="${doc.data_url}" alt="${escapeHtml(doc.name)}" style="max-width:100%; max-height:70vh; border-radius:10px; display:block; margin:0 auto;">`;
        } else {
            body.innerHTML = `<iframe src="${doc.data_url}" style="width:100%; height:68vh; border:1px solid var(--p-border); border-radius:10px;"></iframe>`;
        }
        const dl = document.getElementById('doc-preview-download');
        if (dl) {
            dl.href = doc.data_url;
            dl.download = doc.name;
        }
        document.getElementById('modal-doc-preview').classList.remove('hidden');
    };

    window.downloadVaultDoc = function (clientId, docKey) {
        const c = allB2bClients.find(x => x.id === clientId);
        const doc = c && c.vault_docs && c.vault_docs[docKey];
        if (!doc || !doc.data_url) {
            return alert('Este documento aún no tiene un archivo cargado para descargar.');
        }
        const a = document.createElement('a');
        a.href = doc.data_url;
        a.download = doc.name || `${docKey}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast(`Descargando ${a.download}...`);
    };

    window.closeDocPreviewModal = function () {
        document.getElementById('modal-doc-preview').classList.add('hidden');
        document.getElementById('doc-preview-body').innerHTML = '';
    };

    window.removeVaultDoc = async function (clientId, docKey) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c || !confirm('¿Eliminar este archivo de la Bóveda?')) return;
        const docs = { ...(c.vault_docs || {}) };
        delete docs[docKey];
        const updated = normalizeClientRecord({ ...c, updated_at: new Date().toISOString(), vault_docs: docs });
        await persistClientRecord(updated);
        showToast('Documento eliminado de Bóveda.');
        window.refreshPulsoIfReady();
    };

    // ------------------------------------------------------------------
    // 8. CONTROL COMERCIAL DE ACTIVOS COLOCADOS (assets_leasing)
    // ------------------------------------------------------------------
    async function loadAssetsLeasingData(showMsg) {
        if (!sb || !dbReady) return;
        try {
            const { data, error } = await sb.from('assets_leasing').select('*').order('id', { ascending: true });
            if (!error && Array.isArray(data)) {
                allAssetsLeasing = data;
                assetsLoadedOnce = true;
                updateSidebarCounters();
                if (activePulsoView === 'activos' || activePulsoView === 'dashboard') renderActivePulsoView();
                if (showMsg) showToast('Flota de activos actualizada.');
            }
        } catch (err) {
            console.warn('Error cargando assets_leasing:', err);
        }
    }

    let assetFilters = { status: 'ALL', search: '' };

    window.onAssetFilterChange = function () {
        assetFilters.status = document.getElementById('ast-filter-status')?.value || 'ALL';
        assetFilters.search = (document.getElementById('ast-filter-search')?.value || '').trim().toLowerCase();
        renderAssetsView();
    };

    function isAssetAvailable(a) {
        const st = (a.status || '').toLowerCase();
        const hasClient = Boolean((a.assigned_client || '').trim());
        return !hasClient || ['recibida', 'disponible', 'almacen'].includes(st);
    }

    function renderAssetsView() {
        const container = document.getElementById('pview-activos');
        if (!container) return;

        const total = allAssetsLeasing.length;
        const avail = allAssetsLeasing.filter(a => isAssetAvailable(a)).length;
        const assigned = allAssetsLeasing.filter(a => !isAssetAvailable(a) && (a.status || '').toLowerCase() !== 'reservada' && (a.status || '').toLowerCase() !== 'en retiro').length;
        const reserved = allAssetsLeasing.filter(a => (a.status || '').toLowerCase() === 'reservada').length;
        const placedClients = allB2bClients.filter(c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding');
        const pendingPlaced = placedClients.filter(c => getClientAssignedAssets(c).length === 0);

        const filteredAssets = allAssetsLeasing.filter(a => {
            const st = (a.status || '').toLowerCase();
            const isAvail = isAssetAvailable(a);
            if (assetFilters.status === 'AVAIL' && !isAvail) return false;
            if (assetFilters.status === 'ASSIGNED' && (isAvail || st === 'reservada' || st === 'en retiro')) return false;
            if (assetFilters.status === 'RESERVED' && st !== 'reservada') return false;
            if (assetFilters.search) {
                const hay = `${a.id} ${a.model} ${a.serial_number} ${a.assigned_client} ${a.location}`.toLowerCase();
                if (!hay.includes(assetFilters.search)) return false;
            }
            return true;
        });

        const statusBadge = (a) => {
            const s = (a.status || '').toLowerCase();
            if (isAssetAvailable(a) && s !== 'reservada' && s !== 'en retiro') return '<span class="p-badge p-badge-cobalt">Disponible</span>';
            if (s === 'assigned' || s === 'instalada') return '<span class="p-badge p-badge-emerald">Instalada</span>';
            if (s === 'reservada') return '<span class="p-badge p-badge-amber">Reservada</span>';
            if (s === 'en retiro') return '<span class="p-badge p-badge-red">En Retiro</span>';
            return '<span class="p-badge p-badge-cobalt">Disponible</span>';
        };

        const canDelete = currentUserRole === 'Administrador';

        container.innerHTML = `
            <div class="p-kpi-grid" style="margin-bottom:16px;">
                <div class="p-kpi-card"><div class="p-kpi-label">Flota Total Registrada</div><div class="p-kpi-val">${total}</div><div class="p-kpi-sub">Tabla Supabase assets_leasing</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Disponibles (Sin Cliente)</div><div class="p-kpi-val" style="color:var(--p-cobalt);">${avail}</div><div class="p-kpi-sub">Listas para asignar a cliente</div></div>
                <div class="p-kpi-card"><div class="p-kpi-label">Instaladas con Cliente</div><div class="p-kpi-val" style="color:var(--p-emerald);">${assigned}</div><div class="p-kpi-sub">${reserved} reservadas en cierre</div></div>
                <div class="p-kpi-card ${pendingPlaced.length > 0 ? 'danger-tint' : ''}" onclick="switchPulsoView('embudo')"><div class="p-kpi-label" style="${pendingPlaced.length > 0 ? 'color:#dc2626;' : ''}">Colocadas Sin Activo</div><div class="p-kpi-val" style="${pendingPlaced.length > 0 ? 'color:#dc2626;' : ''}">${pendingPlaced.length}</div><div class="p-kpi-sub">${pendingPlaced.length > 0 ? pendingPlaced.map(x => x.company_name).join(', ') : 'Todas las colocadas tienen máquina'}</div></div>
            </div>

            ${pendingPlaced.length > 0 ? `
                <div class="p-card" style="margin-bottom:16px; border-color:rgba(239,68,68,0.4); background:rgba(239,68,68,0.04);">
                    <div class="p-section-head" style="margin-bottom:6px;">
                        <span class="p-section-title" style="color:#dc2626;">⚠ Clientes en "Colocada / Activo" pendientes de asignar máquina (${pendingPlaced.length})</span>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        ${pendingPlaced.map(c => `<button type="button" class="p-btn p-btn-xs p-btn-danger" onclick="openAssignAssetForClient('${c.id}')">Asignar activo a ${escapeHtml(c.company_name)}</button>`).join('')}
                    </div>
                </div>
            ` : ''}

            <div class="p-card">
                <div class="p-section-head">
                    <div>
                        <span class="p-section-title">Relación Maestra de Activos Vending</span>
                        <div class="p-section-sub">Registra todas tus máquinas (con o sin cliente) y asígnalas directo a tus clientes del embudo.</div>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                        <input id="ast-filter-search" type="text" value="${escapeHtml(assetFilters.search)}" placeholder="Buscar ID, serie, cliente..." oninput="onAssetFilterChange()" style="width:180px; padding:6px 10px; font-size:0.78rem;">
                        <select id="ast-filter-status" onchange="onAssetFilterChange()" style="width:155px; padding:6px 10px; font-size:0.78rem;">
                            <option value="ALL">Todos los estatus</option>
                            <option value="AVAIL" ${assetFilters.status === 'AVAIL' ? 'selected' : ''}>Disponibles</option>
                            <option value="ASSIGNED" ${assetFilters.status === 'ASSIGNED' ? 'selected' : ''}>Instaladas</option>
                            <option value="RESERVED" ${assetFilters.status === 'RESERVED' ? 'selected' : ''}>Reservadas</option>
                        </select>
                        <button type="button" class="p-btn p-btn-xs" onclick="loadAssetsLeasingData(true)">Actualizar</button>
                        <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openAssetEditorModal('')">+ Registrar Máquina</button>
                    </div>
                </div>
                <div class="p-table-wrap">
                    <table class="p-table">
                        <thead>
                            <tr>
                                <th>ID Máquina</th>
                                <th>Modelo</th>
                                <th>No. Serie</th>
                                <th>Estatus</th>
                                <th>Cliente Asignado</th>
                                <th>Vínculo Embudo</th>
                                <th>Ubicación / Notas</th>
                                <th>Fecha Colocación</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredAssets.length ? filteredAssets.map(a => {
                                const linkedClient = findClientForAsset(a);
                                const linkPill = linkedClient
                                    ? `<span class="p-badge p-badge-emerald" style="cursor:pointer;" onclick="openLeadQuickDrawer('${linkedClient.id}')">${escapeHtml(STAGE_SHORT[canonicalStage(linkedClient.stage, linkedClient.classification)] || linkedClient.stage)}</span>`
                                    : (a.assigned_client ? '<span class="p-badge p-badge-slate">Externo / Sin lead</span>' : '<span class="p-badge p-badge-cobalt">Libre</span>');
                                return `
                                    <tr>
                                        <td><strong>${escapeHtml(a.id)}</strong></td>
                                        <td>${escapeHtml(a.model || 'AMS LTC39')}</td>
                                        <td>${escapeHtml(a.serial_number || '—')}</td>
                                        <td>${statusBadge(a)}</td>
                                        <td><strong>${escapeHtml(a.assigned_client || 'En Almacén / Disponible')}</strong></td>
                                        <td>${linkPill}</td>
                                        <td>${escapeHtml(a.location || '—')}</td>
                                        <td>${formatShortDate(a.assignment_date)}</td>
                                        <td>
                                            <div style="display:flex; gap:5px;">
                                                <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="openAssetEditorModal('${escapeHtml(a.id)}')">Editar / Asignar</button>
                                                ${canDelete ? `<button type="button" class="p-btn p-btn-xs p-btn-danger" onclick="deleteAssetRecord('${escapeHtml(a.id)}')">×</button>` : ''}
                                            </div>
                                        </td>
                                    </tr>
                                `;
                            }).join('') : `<tr><td colspan="9" style="text-align:center; padding:26px; color:var(--p-muted);">Sin activos que coincidan con el filtro.</td></tr>`}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }

    window.loadAssetsLeasingData = loadAssetsLeasingData;

    window.deleteAssetRecord = async function (assetId) {
        const a = allAssetsLeasing.find(x => x.id === assetId);
        if (!a || !confirm(`¿Eliminar la máquina "${assetId}" de la relación de activos?`)) return;
        try {
            const prevClient = a.assigned_client;
            const { error } = await sb.from('assets_leasing').delete().eq('id', assetId);
            if (error) throw error;
            await loadAssetsLeasingData(false);
            if (prevClient) await syncClientsWithAssets([prevClient]);
            showToast(`Máquina ${assetId} eliminada.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('No se pudo eliminar en assets_leasing (verifica políticas RLS): ' + (err.message || err));
        }
    };

    window.openAssetEditorModal = function (assetId, prefillClient) {
        const a = allAssetsLeasing.find(x => x.id === assetId) || null;
        document.getElementById('ast-is-edit').value = a ? '1' : '0';
        document.getElementById('ast-id').value = a ? a.id : `VM-AS-${String(allAssetsLeasing.length + 1).padStart(2, '0')}`;
        document.getElementById('ast-id').readOnly = Boolean(a);
        document.getElementById('ast-model').value = (a && a.model) || 'AMS LTC39';
        document.getElementById('ast-serial').value = (a && a.serial_number) || '';
        const defaultSt = prefillClient ? 'assigned' : ((a && a.status) || 'recibida');
        document.getElementById('ast-status').value = defaultSt;

        const inp = document.getElementById('ast-client');
        const dl = document.getElementById('ast-client-list');
        // Prioritize clients in Colocada / Contrato first inside datalist
        const ordered = [...allB2bClients].sort((x, y) => {
            const p = c => canonicalStage(c.stage, c.classification) === 'Máquina Colocada · Onboarding' ? 0 : 1;
            return p(x) - p(y);
        });
        const clientNames = [...new Set(ordered.map(c => c.company_name).filter(Boolean))];
        if (a && a.assigned_client && !clientNames.includes(a.assigned_client)) clientNames.unshift(a.assigned_client);
        if (dl) {
            dl.innerHTML = clientNames.map(n => `<option value="${escapeHtml(n)}"></option>`).join('');
        }
        if (inp) {
            inp.value = prefillClient || (a && a.assigned_client) || '';
        }

        document.getElementById('ast-date').value = (a && a.assignment_date) || todayIso();
        document.getElementById('ast-location').value = (a && a.location) || (prefillClient ? `Instalada en ${prefillClient}` : 'Almacén Central');
        document.getElementById('modal-asset-editor').classList.remove('hidden');
    };

    window.closeAssetEditorModal = function () {
        document.getElementById('modal-asset-editor').classList.add('hidden');
    };

    window.saveAssetEditor = async function (e) {
        e.preventDefault();
        const isEdit = document.getElementById('ast-is-edit').value === '1';
        const id = document.getElementById('ast-id').value.trim();
        const prevAsset = allAssetsLeasing.find(x => x.id === id);
        const prevClient = prevAsset ? prevAsset.assigned_client : null;

        const assignedClient = document.getElementById('ast-client').value.trim() || null;
        let statusVal = document.getElementById('ast-status').value;
        if (assignedClient && statusVal === 'recibida') statusVal = 'assigned';
        if (!assignedClient && statusVal === 'assigned') statusVal = 'recibida';

        const dateVal = document.getElementById('ast-date').value || todayIso();
        const serialVal = document.getElementById('ast-serial').value.trim() || id;
        const locationVal = document.getElementById('ast-location').value.trim()
            || (assignedClient ? `Instalada en ${assignedClient}` : 'Almacén Central');

        const payload = {
            id,
            name: assignedClient || 'Equipo Snackeando',
            type: (prevAsset && prevAsset.type) || 'vending_machine',
            model: document.getElementById('ast-model').value.trim() || 'AMS LTC39',
            serial_number: serialVal,
            status: statusVal,
            lease_start_date: (prevAsset && prevAsset.lease_start_date) || dateVal,
            lease_months: (prevAsset && prevAsset.lease_months != null) ? prevAsset.lease_months : 48,
            monthly_cost: (prevAsset && prevAsset.monthly_cost != null) ? prevAsset.monthly_cost : 0,
            assigned_client: assignedClient,
            assignment_date: assignedClient ? dateVal : null,
            location: locationVal
        };

        try {
            if (isEdit) {
                const { error } = await sb.from('assets_leasing').update(payload).eq('id', id);
                if (error) throw error;
            } else {
                const { error } = await sb.from('assets_leasing').insert([payload]);
                if (error) throw error;
            }
            window.closeAssetEditorModal();
            await loadAssetsLeasingData(false);
            await syncClientsWithAssets([prevClient, assignedClient]);
            showToast(`Máquina ${id} guardada y vinculada en Relación de Activos.`);
            window.refreshPulsoIfReady();
            if (activeClosureClientId) {
                window.openContractClosureModal(activeClosureClientId);
            }
        } catch (err) {
            alert('No se pudo guardar en assets_leasing: ' + (err.message || err));
        }
    };

    // ------------------------------------------------------------------
    // 8B. CENTRO DE CIERRE, CONTRATO RENTA CERO Y ACTIVACIÓN → CARTERA ACTIVA
    // ------------------------------------------------------------------
    let activeClosureClientId = null;

    window.closeContractClosureModal = function () {
        activeClosureClientId = null;
        document.getElementById('modal-contract-closure')?.classList.add('hidden');
    };

    window.returnClientToFunnel = async function (clientId) {
        if (currentUserRole !== 'Administrador') {
            return alert('Solo el Administrador puede regresar un cliente de Cartera Activa al Embudo.');
        }
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        if (!confirm(`¿Regresar a "${c.company_name}" de Cartera Activa a etapa 4- Contrato / KYC del Embudo?`)) return;
        const def = getStageDefaultFollowup('Contrato / KYC en Trámite');
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            stage: 'Contrato / KYC en Trámite',
            classification: 'Lead por Contratar',
            machine_status: 'En revisión / Contrato',
            next_action: def.next_action,
            next_action_date: def.next_action_date
        });
        addActivityEntry(updated, 'Etapa', 'Administrador regresó la cuenta de Cartera Activa a 4- Contrato / KYC.');
        try {
            await persistClientRecord(updated);
            showToast(`"${updated.company_name}" regresado al Embudo (4- Contrato / KYC).`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error regresando cuenta al embudo: ' + (err.message || err));
        }
    };

    window.openContractClosureModal = function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        activeClosureClientId = clientId;
        const body = document.getElementById('contract-closure-body');
        if (!body) return;

        const st = canonicalStage(c.stage, c.classification);
        const isContractStageOrPlaced = st === 'Contrato / KYC en Trámite' || st === 'Máquina Colocada · Onboarding';
        const isAdmin = currentUserRole === 'Administrador';
        const engine = window.SnackeandoContractEngine;
        const readiness = engine ? engine.validateClientContractReadiness(c) : {
            missingFields: [], missingDocs: [], missingOptionalNotarial: [], missingOperatorFields: [], isFieldsComplete: true, isDocsComplete: true
        };

        const docs = c.vault_docs || {};
        const kycTypes = [
            { key: 'csf', flag: 'kyc_csf', label: 'CSF Actualizada' },
            { key: 'acta_poder', flag: 'kyc_acta', label: 'Acta y Poder' },
            { key: 'ine', flag: 'kyc_ine', label: 'INE Rep. Legal' },
            { key: 'domicilio', flag: 'kyc_domicilio', label: 'Comprobante Planta' }
        ];
        const kycDoneCount = kycTypes.filter(k => docs[k.key] || c[k.flag]).length;
        const signedOk = hasSignedContract(c);
        const linkedAssets = getClientAssignedAssets(c);
        const availableAssets = allAssetsLeasing.filter(a => isAssetAvailable(a));
        const selectableAssets = [
            ...linkedAssets,
            ...availableAssets.filter(a => !linkedAssets.some(la => la.id === a.id))
        ];

        const canGeneratePdf = isContractStageOrPlaced && Boolean(c.contract_vobo_approved) && readiness.isFieldsComplete;
        const hasAssetOrSelected = linkedAssets.length > 0 || selectableAssets.length > 0;
        const canConfirmNormal = Boolean(c.contract_generated_at) && signedOk && hasAssetOrSelected;
        const canConfirmNow = canConfirmNormal || (isAdmin && Boolean(c.contract_exception_approved));

        const waMissing = !c.contact_phone;

        body.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:14px;">
                <div>
                    <div style="font-size:0.72rem; font-weight:800; color:var(--p-indigo); text-transform:uppercase;">Centro de Cierre · Contrato Renta Cero y Activación</div>
                    <h3 style="font-size:1.22rem; font-weight:800; margin:2px 0;">${escapeHtml(c.company_name || 'Sin nombre')}</h3>
                    <div style="font-size:0.76rem; color:var(--p-muted);">Etapa actual: <strong>${escapeHtml(STAGE_SHORT[st] || st)}</strong> · ${c.planned_machines || 1} máquina(s) acordada(s) · Ejecutivo: ${escapeHtml(getSellerDisplayName(c.sales_rep))}</div>
                </div>
                <button type="button" class="p-btn p-btn-xs" onclick="closeContractClosureModal()">✕</button>
            </div>

            ${!isContractStageOrPlaced ? `
                <div style="background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.45); color:#92400e; padding:10px 12px; border-radius:10px; font-size:0.78rem; margin-bottom:12px;">
                    <strong>Nota de etapa:</strong> La generación del Contrato PDF solo se habilita en la fase <strong>4- Contrato / KYC</strong> (posterior al Vo.Bo. del Administrador).
                </div>
            ` : ''}

            <!-- PASO 1: PEDIR DOCUMENTACIÓN POR WHATSAPP -->
            <div class="p-closure-step ${kycDoneCount === 4 ? 'done' : ''}">
                <div class="p-closure-step-head">
                    <span class="p-closure-step-title">1. Solicitar Documentación Legal y Fiscal al Cliente (WhatsApp)</span>
                    <span class="p-badge ${kycDoneCount === 4 ? 'p-badge-emerald' : 'p-badge-slate'}">KYC ${kycDoneCount}/4</span>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <button type="button" class="p-btn p-btn-xs p-btn-emerald" onclick="sendKycRequestWhatsApp('${c.id}')">📲 Pedir Documentación por WhatsApp</button>
                    <button type="button" class="p-btn p-btn-xs" onclick="copyKycRequestWhatsApp('${c.id}')">Copiar Texto WhatsApp</button>
                    <span style="font-size:0.73rem; color:var(--p-muted);">${waMissing ? 'Sin teléfono registrado: puedes copiar el texto y pegarlo manual.' : `Destino: ${escapeHtml(c.contact_phone)} (${escapeHtml(c.contact_name || 'Contacto')})`}</span>
                </div>
            </div>

            <!-- PASO 2: DATOS FISCALES / LEGALES Y CARGA KYC -->
            <div class="p-closure-step ${readiness.isFieldsComplete && readiness.isDocsComplete ? 'done' : ''}">
                <div class="p-closure-step-head">
                    <span class="p-closure-step-title">2. Datos Fiscales del Titular y Bóveda KYC (Precarga del Contrato)</span>
                    <span class="p-badge ${readiness.isFieldsComplete ? 'p-badge-emerald' : 'p-badge-amber'}">${readiness.isFieldsComplete ? 'Datos completos' : `Faltan ${readiness.missingFields.length} dato(s)`}</span>
                </div>

                ${(readiness.missingFields.length || readiness.missingDocs.length) ? `
                    <div style="background:rgba(245,158,11,0.11); border:1px solid rgba(245,158,11,0.4); color:#92400e; padding:8px 10px; border-radius:8px; font-size:0.74rem; margin-bottom:10px;">
                        ${readiness.missingFields.length ? `<div><strong>Faltan datos obligatorios para generar contrato:</strong> ${escapeHtml(readiness.missingFields.join(', '))}</div>` : ''}
                        ${readiness.missingDocs.length ? `<div><strong>Documentos KYC pendientes en Bóveda:</strong> ${escapeHtml(readiness.missingDocs.join(', '))}</div>` : ''}
                    </div>
                ` : ''}

                <div class="grid-3" style="gap:8px; margin-bottom:8px;">
                    <div><label class="field-label">Razón Social *</label><input id="cc-legal-name" type="text" value="${escapeHtml(c.legal_name)}" placeholder="Empresa S.A. de C.V."></div>
                    <div><label class="field-label">RFC *</label><input id="cc-rfc" type="text" value="${escapeHtml(c.rfc)}" style="text-transform:uppercase;" placeholder="ABC210101XX1"></div>
                    <div><label class="field-label">Régimen Fiscal *</label><input id="cc-regime" type="text" value="${escapeHtml(c.fiscal_regime)}" placeholder="601 General de Ley PM"></div>
                </div>
                <div class="grid-3" style="gap:8px; margin-bottom:8px;">
                    <div><label class="field-label">Representante Legal (Firma) *</label><input id="cc-rep-name" type="text" value="${escapeHtml(c.legal_rep_name)}" placeholder="Nombre completo"></div>
                    <div><label class="field-label">Cargo / Carácter *</label><input id="cc-rep-role" type="text" value="${escapeHtml(c.legal_rep_role)}" placeholder="Apoderado Legal / Adm. Único"></div>
                    <div><label class="field-label">Máq. a Contratar *</label><input id="cc-planned-mach" type="number" min="1" max="99" value="${Math.max(1, c.planned_machines || 1)}"></div>
                </div>
                <div class="grid-4" style="gap:8px; margin-bottom:8px;">
                    <div><label class="field-label">Escritura Constitutiva</label><input id="cc-acta-num" type="text" value="${escapeHtml(c.legal_acta_num)}" placeholder="No. Escritura"></div>
                    <div><label class="field-label">Fecha Escritura</label><input id="cc-acta-date" type="text" value="${escapeHtml(c.legal_acta_date)}" placeholder="DD/MM/AAAA"></div>
                    <div><label class="field-label">Notario No. / Ciudad</label><input id="cc-notary" type="text" value="${escapeHtml([c.legal_notary_num, c.legal_notary_city].filter(Boolean).join(' / '))}" placeholder="Ej. 45 / Toluca"></div>
                    <div><label class="field-label">Escritura Poder</label><input id="cc-poder-num" type="text" value="${escapeHtml(c.legal_poder_num)}" placeholder="Si aplica"></div>
                </div>
                <div class="grid-3" style="gap:8px; margin-bottom:10px;">
                    <div style="grid-column: span 2;"><label class="field-label">Domicilio Completo Planta *</label><input id="cc-address" type="text" value="${escapeHtml(c.address)}" placeholder="Calle, No., Parque Ind., CP, Municipio"></div>
                    <div><label class="field-label">Área Instalación / m² *</label><input id="cc-spot-area" type="text" value="${escapeHtml(c.spot_area)}" placeholder="Ej. Comedor · 1.5 m²"></div>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        ${kycTypes.map(k => {
                            const hasFile = Boolean(docs[k.key]);
                            const checked = hasFile || Boolean(c[k.flag]);
                            return `
                                <label class="p-btn p-btn-xs ${checked ? 'p-btn-emerald' : ''}" style="cursor:pointer;">
                                    ${checked ? '✓' : '+'} ${escapeHtml(k.label)}
                                    <input type="file" accept=".pdf,image/*" style="display:none;" onchange="handleVaultFileUpload('${c.id}','${k.key}',this)">
                                </label>
                            `;
                        }).join('')}
                    </div>
                    <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="saveClosureLegalFields('${c.id}')">Guardar Datos Fiscales</button>
                </div>
            </div>

            <!-- PASO 3: VOBO ADMIN + GENERAR CONTRATO PDF + SUBIR CONTRATO FIRMADO -->
            <div class="p-closure-step ${c.contract_vobo_approved && c.contract_generated_at && signedOk ? 'done' : ''}">
                <div class="p-closure-step-head">
                    <span class="p-closure-step-title">3. Vo.Bo. Administrador → Generar Contrato PDF → Cargar Contrato Firmado</span>
                    <span class="p-badge ${signedOk ? 'p-badge-emerald' : 'p-badge-slate'}">${signedOk ? '✓ Contrato Firmado Cargado' : 'Pendiente Firma'}</span>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    ${isAdmin ? `
                        <button type="button" class="p-btn p-btn-xs ${c.contract_vobo_approved ? 'p-btn-emerald' : ''}" onclick="toggleContractVoBo('${c.id}')">
                            ${c.contract_vobo_approved ? `✓ Vo.Bo. Aprobado (${escapeHtml(c.contract_vobo_by || 'Admin')})` : '🛡️ Dar Vo.Bo. Administrador'}
                        </button>
                    ` : `
                        <span class="p-badge ${c.contract_vobo_approved ? 'p-badge-emerald' : 'p-badge-amber'}">${c.contract_vobo_approved ? '✓ Vo.Bo. Admin Aprobado' : '⏳ Esperando Vo.Bo. del Administrador'}</span>
                    `}

                    <button type="button" class="p-btn p-btn-xs p-btn-primary" onclick="generateLeadContractPdf('${c.id}')" ${canGeneratePdf ? '' : 'disabled title="Requiere Fase 4, Vo.Bo. del Administrador y datos fiscales obligatorios"'}>
                        📄 ${c.contract_generated_at ? 'Volver a Descargar Contrato PDF' : 'Generar Contrato PDF'}
                    </button>

                    <label class="p-btn p-btn-xs ${signedOk ? 'p-btn-emerald' : ''}" style="cursor:pointer;">
                        ${signedOk ? '✓ Contrato Firmado Subido (Reemplazar)' : '📤 Subir Contrato Firmado (Obligatorio)'}
                        <input type="file" accept=".pdf,image/*" style="display:none;" onchange="handleVaultFileUpload('${c.id}','contrato',this)">
                    </label>
                    ${docs.contrato ? `<button type="button" class="p-btn p-btn-xs" onclick="previewVaultDoc('${c.id}','contrato')">Ver Firmado</button>` : ''}
                </div>
            </div>

            <!-- PASO 4: ASIGNAR MÁQUINA DISPONIBLE + CONFIRMAR INSTALACIÓN -> CARTERA ACTIVA -->
            <div class="p-closure-step ${linkedAssets.length > 0 && st === 'Máquina Colocada · Onboarding' ? 'done' : ''}">
                <div class="p-closure-step-head">
                    <span class="p-closure-step-title">4. Asignar Máquina de Relación de Activos y Confirmar Instalación</span>
                    <span class="p-badge ${linkedAssets.length > 0 ? 'p-badge-emerald' : 'p-badge-cobalt'}">${selectableAssets.length} unidad(es) seleccionable(s)</span>
                </div>

                ${selectableAssets.length === 0 ? `
                    <div style="background:rgba(239,68,68,0.09); border:1px solid rgba(239,68,68,0.35); color:#b91c1c; padding:8px 10px; border-radius:8px; font-size:0.75rem; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span>No hay máquinas disponibles en almacén en <strong>Relación de Activos</strong>. Registra o libera una máquina primero.</span>
                        <button type="button" class="p-btn p-btn-xs" onclick="closeContractClosureModal(); switchPulsoView('activos');">+ Ir a Relación de Activos</button>
                    </div>
                ` : `
                    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:8px; margin-bottom:10px;">
                        ${selectableAssets.map(a => {
                            const isLinked = linkedAssets.some(la => la.id === a.id);
                            return `
                                <label style="display:flex; align-items:center; gap:8px; padding:7px 10px; border:1px solid var(--p-border); border-radius:8px; background:var(--p-surface); font-size:0.76rem; cursor:pointer;">
                                    <input type="checkbox" class="cc-asset-chk" value="${escapeHtml(a.id)}" ${isLinked ? 'checked' : ''} style="width:auto;">
                                    <div>
                                        <strong>${escapeHtml(a.id)}</strong> · ${escapeHtml(a.model || 'AMS LTC39')}
                                        <div style="font-size:0.69rem; color:var(--p-muted);">Serie: ${escapeHtml(a.serial_number || 's/d')} · ${isLinked ? 'Asignada a este cliente' : 'Disponible'}</div>
                                    </div>
                                </label>
                            `;
                        }).join('')}
                    </div>
                `}

                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; border-top:1px solid var(--p-border); padding-top:10px;">
                    <div>
                        ${isAdmin ? `
                            <label style="display:flex; align-items:center; gap:6px; font-size:0.74rem; color:#b45309; cursor:pointer;">
                                <input type="checkbox" style="width:auto;" ${c.contract_exception_approved ? 'checked' : ''} onchange="toggleContractException('${c.id}')">
                                <span>Excepción de Administrador (permitir instalar sin contrato firmado)</span>
                            </label>
                        ` : `<span style="font-size:0.72rem; color:var(--p-muted);">Candado activo: requiere Contrato PDF generado, Firmado subido y Máquina seleccionada.</span>`}
                    </div>
                    <button type="button" class="p-btn p-btn-emerald" onclick="confirmClientInstallation('${c.id}')" ${canConfirmNow ? '' : 'disabled title="Requiere PDF generado, Contrato Firmado subido y 1+ máquina seleccionada (o Excepción Admin)"'}>
                        ✅ Confirmar Instalación → Cartera Activa
                    </button>
                </div>
            </div>
        `;

        document.getElementById('modal-contract-closure').classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    };

    window.sendKycRequestWhatsApp = async function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c || !window.SnackeandoContractEngine) return;
        const liveContactName = (activeDrawerClientId === clientId && document.getElementById('drw-contact-name')?.value?.trim())
            || (activeDossierId === clientId && document.getElementById('dos-contact-name')?.value?.trim())
            || c.contact_name;
        const livePhone = (activeDrawerClientId === clientId && document.getElementById('drw-contact-phone')?.value?.trim())
            || (activeDossierId === clientId && document.getElementById('dos-contact-phone')?.value?.trim())
            || c.contact_phone;
        const msg = window.SnackeandoContractEngine.buildKycRequestWhatsAppText({ ...c, contact_name: liveContactName });
        const digits = String(livePhone || '').replace(/\D/g, '');
        if (!digits) {
            try { await navigator.clipboard.writeText(msg); } catch (_) { }
            window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
            showToast('Sin teléfono guardado: abriendo WhatsApp para elegir contacto (mensaje también copiado).');
        } else {
            const waNum = digits.length === 10 ? `52${digits}` : digits;
            window.open(`https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
        }
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            contract_status: c.contract_signed ? c.contract_status : 'Documentación solicitada por WA'
        });
        addActivityEntry(updated, 'WhatsApp', 'Solicitud de documentación enviada por WhatsApp para elaboración de contrato.');
        try {
            await persistClientRecord(updated);
            window.refreshPulsoIfReady();
        } catch (_) { }
    };

    window.copyKycRequestWhatsApp = function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c || !window.SnackeandoContractEngine) return;
        const liveContactName = (activeDrawerClientId === clientId && document.getElementById('drw-contact-name')?.value?.trim())
            || (activeDossierId === clientId && document.getElementById('dos-contact-name')?.value?.trim())
            || c.contact_name;
        const msg = window.SnackeandoContractEngine.buildKycRequestWhatsAppText({ ...c, contact_name: liveContactName });
        navigator.clipboard.writeText(msg).then(() => showToast('Mensaje WhatsApp de solicitud de documentación copiado.'));
    };

    window.saveClosureLegalFields = async function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const g = (id) => (document.getElementById(id)?.value || '').trim();
        const notaryParts = g('cc-notary').split('/').map(s => s.trim());
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            legal_name: g('cc-legal-name'),
            rfc: g('cc-rfc').toUpperCase(),
            fiscal_regime: g('cc-regime'),
            legal_rep_name: g('cc-rep-name'),
            legal_rep_role: g('cc-rep-role'),
            planned_machines: Math.max(1, parseInt(g('cc-planned-mach'), 10) || 1),
            legal_acta_num: g('cc-acta-num'),
            legal_acta_date: g('cc-acta-date'),
            legal_notary_num: notaryParts[0] || '',
            legal_notary_city: notaryParts[1] || '',
            legal_poder_num: g('cc-poder-num'),
            address: g('cc-address'),
            spot_area: g('cc-spot-area')
        });
        addActivityEntry(updated, 'KYC / Contrato', 'Datos fiscales y legales del Titular actualizados.');
        try {
            await persistClientRecord(updated);
            showToast('Datos fiscales y legales guardados.');
            window.refreshPulsoIfReady();
            window.openContractClosureModal(clientId);
        } catch (err) {
            alert('Error guardando datos fiscales: ' + (err.message || err));
        }
    };

    window.toggleContractVoBo = async function (clientId) {
        if (currentUserRole !== 'Administrador') return;
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const next = !Boolean(c.contract_vobo_approved);
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            contract_vobo_approved: next,
            contract_vobo_by: next ? ((currentAdmin && currentAdmin.username) || 'Administrador') : '',
            contract_vobo_at: next ? new Date().toISOString() : ''
        });
        addActivityEntry(updated, 'Vo.Bo. Contrato', next ? 'Administrador aprobó Vo.Bo. para generar Contrato PDF.' : 'Vo.Bo. de contrato retirado.');
        try {
            await persistClientRecord(updated);
            showToast(next ? 'Vo.Bo. aprobado. Ya se puede generar el Contrato PDF.' : 'Vo.Bo. retirado.');
            window.refreshPulsoIfReady();
            window.openContractClosureModal(clientId);
        } catch (err) {
            alert('Error actualizando Vo.Bo.: ' + (err.message || err));
        }
    };

    window.generateLeadContractPdf = async function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c || !window.SnackeandoContractEngine) return;
        const st = canonicalStage(c.stage, c.classification);
        if (st !== 'Contrato / KYC en Trámite' && st !== 'Máquina Colocada · Onboarding') {
            return alert('El contrato PDF solo puede generarse cuando el lead está en fase 4- Contrato / KYC.');
        }
        if (!c.contract_vobo_approved) {
            return alert('Se requiere el Vo.Bo. del Administrador antes de generar el Contrato PDF.');
        }
        const readiness = window.SnackeandoContractEngine.validateClientContractReadiness(c);
        if (!readiness.isFieldsComplete) {
            return alert(`Completa primero los datos fiscales obligatorios: ${readiness.missingFields.join(', ')}`);
        }

        const linked = getClientAssignedAssets(c);
        const opened = window.SnackeandoContractEngine.openArmoredContractPrintView(c, linked);
        if (!opened) return;

        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            contract_generated_at: new Date().toISOString(),
            contract_status: c.contract_signed ? c.contract_status : 'Contrato PDF generado · En firma'
        });
        addActivityEntry(updated, 'Contrato PDF', 'Contrato Renta Cero generado y abierto para descarga PDF.');
        try {
            await persistClientRecord(updated);
            window.refreshPulsoIfReady();
            window.openContractClosureModal(clientId);
        } catch (_) { }
    };

    window.toggleContractException = async function (clientId) {
        if (currentUserRole !== 'Administrador') return;
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const next = !Boolean(c.contract_exception_approved);
        const updated = normalizeClientRecord({
            ...c,
            updated_at: new Date().toISOString(),
            contract_exception_approved: next,
            contract_exception_by: next ? ((currentAdmin && currentAdmin.username) || 'Administrador') : ''
        });
        addActivityEntry(updated, 'Excepción Admin', next ? 'Administrador autorizó excepción para instalar sin contrato firmado cargado.' : 'Excepción de instalación retirada.');
        try {
            await persistClientRecord(updated);
            window.refreshPulsoIfReady();
            window.openContractClosureModal(clientId);
        } catch (err) {
            alert('Error guardando excepción: ' + (err.message || err));
        }
    };

    window.confirmClientInstallation = async function (clientId) {
        const c = allB2bClients.find(x => x.id === clientId);
        if (!c) return;
        const isAdmin = currentUserRole === 'Administrador';
        const selectedIds = Array.from(document.querySelectorAll('.cc-asset-chk:checked')).map(el => el.value);
        const alreadyLinked = getClientAssignedAssets(c).map(a => a.id);
        const finalAssetIds = [...new Set([...alreadyLinked, ...selectedIds])];

        if (!isAdmin || !c.contract_exception_approved) {
            if (!c.contract_generated_at) return alert('Primero debes generar el Contrato PDF en el Paso 3.');
            if (!hasSignedContract(c)) return alert('Candado obligatorio: sube el Contrato Firmado en el Paso 3 antes de confirmar instalación.');
            if (finalAssetIds.length === 0) return alert('Selecciona al menos 1 máquina disponible de Relación de Activos en el Paso 4.');
        }

        try {
            const today = todayIso();
            for (const assetId of selectedIds) {
                const { error } = await sb.from('assets_leasing').update({
                    status: 'assigned',
                    assigned_client: c.company_name,
                    assignment_date: today,
                    location: `Instalada en ${c.company_name}`,
                    name: c.company_name
                }).eq('id', assetId);
                if (error) throw error;
            }
            await loadAssetsLeasingData(false);

            const updated = normalizeClientRecord({
                ...c,
                updated_at: new Date().toISOString(),
                stage: 'Máquina Colocada · Onboarding',
                classification: 'Cliente Contratado',
                install_date: c.install_date || today,
                contract_start_date: c.contract_start_date || today,
                contract_end_date: c.contract_end_date || calcContractEndDate(today, c.contract_term_months || 12),
                machine_ids: finalAssetIds.join(', '),
                machine_status: 'Colocada en sitio · Operando en Cartera Activa',
                next_action: '',
                next_action_date: ''
            });
            addActivityEntry(updated, 'Instalación Confirmada', `Cliente activado en Cartera Activa con máquina(s): ${finalAssetIds.join(', ') || 'Sin asignar (Excepción Admin)'}.`);
            await persistClientRecord(updated);
            window.closeContractClosureModal();
            showToast(`"${updated.company_name}" activado y enviado a Cartera Activa.`);
            window.refreshPulsoIfReady();
        } catch (err) {
            alert('Error confirmando instalación: ' + (err.message || err));
        }
    };

    // ------------------------------------------------------------------
    // 9. GOBIERNO — USUARIOS Y PERMISOS (snackeando_users)
    // ------------------------------------------------------------------
    async function renderUsersManagementView() {
        const container = document.getElementById('pview-usuarios');
        if (!container || currentUserRole === 'Vendedor') return;

        container.innerHTML = `<div class="p-card">Cargando usuarios desde Supabase...</div>`;
        try {
            const { data, error } = await sb.from('snackeando_users').select('*').order('created_at', { ascending: false });
            if (error) throw error;
            allUsersList = data || [];
        } catch (err) {
            container.innerHTML = `<div class="p-card" style="color:#dc2626;">Error cargando usuarios: ${escapeHtml(err.message)}</div>`;
            return;
        }

        container.innerHTML = `
            <div style="display:grid; grid-template-columns:1fr 1.4fr; gap:16px;" class="p-dossier-grid">
                <div class="p-card">
                    <h3 style="font-size:0.95rem; font-weight:800; margin-bottom:10px;">Crear Nuevo Acceso Comercial</h3>
                    <p style="font-size:0.78rem; color:var(--p-muted); margin-bottom:14px;">Los usuarios con rol <strong>Vendedor</strong> ingresan solo a la gestión comercial B2B (sin Evaluación de Vendedores ni Usuarios).</p>
                    <form onsubmit="createPulsoUser(event)">
                        <div style="margin-bottom:10px;">
                            <label class="field-label">Usuario o Correo *</label>
                            <input id="pu-new-user" type="text" required placeholder="Ej. ventas@snackeando.org">
                        </div>
                        <div style="margin-bottom:10px;">
                            <label class="field-label">Contraseña *</label>
                            <input id="pu-new-pass" type="text" required placeholder="Ej. SnackVentas2026">
                        </div>
                        <div style="margin-bottom:14px;">
                            <label class="field-label">Rol</label>
                            <select id="pu-new-role">
                                <option value="Vendedor">Vendedor (Solo Comercial B2B)</option>
                                <option value="Administrador">Administrador (Acceso Total)</option>
                            </select>
                        </div>
                        <button type="submit" class="p-btn p-btn-primary">Crear Usuario</button>
                    </form>
                </div>

                <div class="p-card">
                    <h3 style="font-size:0.95rem; font-weight:800; margin-bottom:12px;">Cuentas Activas (${allUsersList.length})</h3>
                    <div class="p-table-wrap">
                        <table class="p-table">
                            <thead><tr><th>Usuario</th><th>Clave</th><th>Rol</th><th>Acciones</th></tr></thead>
                            <tbody>
                                ${allUsersList.map(u => `
                                    <tr>
                                        <td><strong>${escapeHtml(u.username)}</strong></td>
                                        <td><code>${escapeHtml(u.password)}</code></td>
                                        <td><span class="p-badge ${u.role === 'Administrador' ? 'p-badge-indigo' : (u.role === 'Vendedor' ? 'p-badge-emerald' : 'p-badge-slate')}">${escapeHtml(u.role)}</span></td>
                                        <td>
                                            <div style="display:flex; gap:6px;">
                                                <button type="button" class="p-btn p-btn-xs" onclick="copyPulsoUserCreds('${u.id}')">Copiar WA</button>
                                                ${u.username !== 'Miguel Mendez' ? `<button type="button" class="p-btn p-btn-xs p-btn-danger" onclick="deletePulsoUser('${u.id}')">Eliminar</button>` : ''}
                                            </div>
                                        </td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        `;
    }

    window.createPulsoUser = async function (e) {
        e.preventDefault();
        const username = document.getElementById('pu-new-user').value.trim();
        const password = document.getElementById('pu-new-pass').value.trim();
        const role = document.getElementById('pu-new-role').value;
        if (!username || !password) return;
        try {
            const { error } = await sb.from('snackeando_users').insert([{ username, password, role }]);
            if (error) throw error;
            showToast(`Usuario ${username} creado como ${role}.`);
            renderUsersManagementView();
        } catch (err) {
            alert('Error creando usuario: ' + err.message);
        }
    };

    window.copyPulsoUserCreds = function (id) {
        const u = allUsersList.find(x => x.id === id);
        if (!u) return;
        const url = window.location.href.split('#')[0].split('?')[0];
        const msg = `Hola, te comparto tu acceso al *Portal Comercial Snackeando*:\n\n🔗 *Enlace:* ${url}\n👤 *Usuario:* ${u.username}\n🔑 *Contraseña:* ${u.password}\n🛡️ *Rol:* ${u.role}`;
        navigator.clipboard.writeText(msg).then(() => showToast('Credenciales copiadas para WhatsApp.'));
    };

    window.deletePulsoUser = async function (id) {
        if (!confirm('¿Revocar este acceso?')) return;
        const { error } = await sb.from('snackeando_users').delete().eq('id', id);
        if (error) return alert('Error: ' + error.message);
        showToast('Acceso revocado.');
        renderUsersManagementView();
    };

    // ------------------------------------------------------------------
    // 10. BARRA DE PROGRESO EN VIVO DEL PORTAL EXTERNO CLIENTE
    // ------------------------------------------------------------------
    window.updateClientPortalProgress = function () {
        const form = document.getElementById('cp-form');
        const fill = document.getElementById('cp-progress-fill');
        const txt = document.getElementById('cp-progress-text');
        if (!form || !fill || !txt) return;

        const requiredIds = [
            'cp-company-name', 'cp-municipality', 'cp-address',
            'cp-contact-name', 'cp-contact-role', 'cp-contact-phone', 'cp-contact-email',
            'cp-headcount', 'cp-shifts', 'cp-spot-area', 'cp-restock-window'
        ];
        const optionalCheckIds = ['cp-tech-roof', 'cp-tech-space', 'cp-tech-110v', 'cp-tech-247'];

        let done = 0;
        const total = requiredIds.length + optionalCheckIds.length;
        requiredIds.forEach(id => {
            const el = document.getElementById(id);
            if (el && String(el.value || '').trim()) done++;
        });
        optionalCheckIds.forEach(id => {
            const el = document.getElementById(id);
            if (el && el.checked) done++;
        });

        const pct = Math.min(100, Math.round((done / total) * 100));
        fill.style.width = `${pct}%`;
        txt.innerText = `${pct}% completado`;
    };

    // ------------------------------------------------------------------
    // 11. ORDENAMIENTO UNIVERSAL ASC/DESC EN TODAS LAS TABLAS
    // ------------------------------------------------------------------
    const SORTABLE_TABLE_SELECTOR = 'table.p-table, table.p-heatmap-table, table.data-table, table.exec-table';
    const ES_MONTH_MAP = {
        ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5,
        jul: 6, ago: 7, sep: 8, oct: 9, nov: 10, dic: 11
    };

    function parseCellSortValue(td) {
        if (!td) return { kind: 'empty', val: '' };
        const raw = (td.dataset && td.dataset.sort !== undefined ? td.dataset.sort : (td.innerText || td.textContent || '')).trim();
        const low = raw.toLowerCase();
        if (!raw || raw === '—' || raw === '-' || low === 's/d' || low === 'n/a' || low === 'sin asignar' || low === 'sin fecha' || low === 'sin dato' || low === 'sin correo' || low === 'sin teléfono' || low === 'plantilla s/d') {
            return { kind: 'empty', val: '' };
        }

        // ISO YYYY-MM-DD
        const isoM = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (isoM) {
            return { kind: 'num', val: Date.UTC(+isoM[1], +isoM[2] - 1, +isoM[3]) };
        }
        // DD/MM/YYYY
        const dmyM = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (dmyM) {
            return { kind: 'num', val: Date.UTC(+dmyM[3], +dmyM[2] - 1, +dmyM[1]) };
        }
        // Spanish short date e.g. 14-dic, 02-ene
        const esM = low.match(/^(\d{1,2})-(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\b/);
        if (esM && Object.prototype.hasOwnProperty.call(ES_MONTH_MAP, esM[2])) {
            return { kind: 'num', val: (ES_MONTH_MAP[esM[2]] * 100) + parseInt(esM[1], 10) };
        }

        // Numeric / unit prefixes (250 emp., 2 máq., 85%, $1,200, 85% · KYC 3/4, 3 / 4)
        const numM = raw.replace(/\$/g, '').replace(/,/g, '').match(/^([+-]?\d+(?:\.\d+)?)\s*(?:%|emp\.?|máq\.?|maq\.?|días|dias|d|h|\/|$|\s)/i);
        if (numM) {
            const parsed = parseFloat(numM[1]);
            if (!Number.isNaN(parsed)) return { kind: 'num', val: parsed };
        }

        return { kind: 'str', val: raw };
    }

    function enhanceSortableTables(root) {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        const tables = scope.querySelectorAll(SORTABLE_TABLE_SELECTOR);
        tables.forEach(tbl => {
            if (tbl.dataset.customSort === 'true' || tbl.dataset.noSort === 'true') return;
            const thead = tbl.querySelector('thead');
            if (!thead) return;
            const headRows = thead.querySelectorAll('tr');
            if (headRows.length !== 1) return;
            const ths = headRows[0].querySelectorAll('th');
            ths.forEach((th, idx) => {
                if (th.dataset.noSort === 'true' || th.colSpan > 1 || th.rowSpan > 1) return;
                const label = (th.innerText || th.textContent || '').replace(/[⇅↑↓]/g, '').trim();
                if (!label || /^(acciones|acción)$/i.test(label)) return;
                if (th.classList.contains('p-th-sortable')) {
                    th.dataset.colIdx = String(idx);
                    return;
                }
                th.classList.add('p-th-sortable');
                th.dataset.colIdx = String(idx);
                if (!th.title) th.title = 'Clic para ordenar ascendente / descendente';
                if (!th.querySelector('.p-sort-ind')) {
                    const ind = document.createElement('span');
                    ind.className = 'p-sort-ind';
                    ind.setAttribute('aria-hidden', 'true');
                    ind.textContent = '⇅';
                    th.appendChild(ind);
                }
            });
        });
    }

    function handleUniversalTableSortClick(e) {
        const th = e.target && e.target.closest ? e.target.closest('th.p-th-sortable') : null;
        if (!th) return;
        const tbl = th.closest('table');
        if (!tbl || tbl.dataset.customSort === 'true' || tbl.dataset.noSort === 'true') return;
        const tbody = tbl.querySelector('tbody');
        if (!tbody) return;

        const colIdx = parseInt(th.dataset.colIdx || '-1', 10);
        if (colIdx < 0) return;

        const nextDir = th.dataset.sortDir === 'asc' ? 'desc' : 'asc';
        tbl.querySelectorAll('thead th.p-th-sortable').forEach(other => {
            other.classList.remove('sort-asc', 'sort-desc');
            delete other.dataset.sortDir;
            const oi = other.querySelector('.p-sort-ind');
            if (oi) oi.textContent = '⇅';
        });

        th.dataset.sortDir = nextDir;
        th.classList.add(nextDir === 'asc' ? 'sort-asc' : 'sort-desc');
        const ind = th.querySelector('.p-sort-ind');
        if (ind) ind.textContent = nextDir === 'asc' ? '↑' : '↓';

        const mult = nextDir === 'asc' ? 1 : -1;
        const rows = Array.from(tbody.querySelectorAll(':scope > tr'));
        const sortableRows = [];
        const fixedRows = [];
        rows.forEach(tr => {
            const firstTd = tr.children[0];
            if (tr.dataset.sortFixed === 'true' || (tr.children.length === 1 && firstTd && firstTd.colSpan > 1)) {
                fixedRows.push(tr);
            } else {
                sortableRows.push(tr);
            }
        });

        sortableRows.sort((ra, rb) => {
            const a = parseCellSortValue(ra.children[colIdx]);
            const b = parseCellSortValue(rb.children[colIdx]);
            if (a.kind === 'empty' && b.kind === 'empty') return 0;
            if (a.kind === 'empty') return 1;
            if (b.kind === 'empty') return -1;
            if (a.kind === 'num' && b.kind === 'num') return (a.val - b.val) * mult;
            if (a.kind !== b.kind) {
                return a.kind === 'num' ? -1 * mult : 1 * mult;
            }
            return String(a.val).localeCompare(String(b.val), 'es', { numeric: true, sensitivity: 'base' }) * mult;
        });

        const frag = document.createDocumentFragment();
        sortableRows.forEach(tr => frag.appendChild(tr));
        fixedRows.forEach(tr => frag.appendChild(tr));
        tbody.appendChild(frag);
    }

    window.enhanceSortableTables = enhanceSortableTables;

    if (!window.__snackeandoUniversalSortBound) {
        window.__snackeandoUniversalSortBound = true;
        document.addEventListener('click', handleUniversalTableSortClick);
        let sortEnhanceScheduled = false;
        const obs = new MutationObserver(() => {
            if (sortEnhanceScheduled) return;
            sortEnhanceScheduled = true;
            requestAnimationFrame(() => {
                sortEnhanceScheduled = false;
                enhanceSortableTables(document);
            });
        });
        if (document.body) {
            obs.observe(document.body, { childList: true, subtree: true });
            enhanceSortableTables(document);
        } else {
            document.addEventListener('DOMContentLoaded', () => {
                obs.observe(document.body, { childList: true, subtree: true });
                enhanceSortableTables(document);
            });
        }
    }
})();
