import { execFileSync } from 'child_process'

const ADMIN_GENERAL = 112 // para armar la sesión de legacy
const LEGACY_TIMEOUT_MS = 240_000

/** Income por dealer (WO, TTK y Generic), en centavos, con el Closing de legacy de verdad (`GeneralReportDao::loadClosing`). Solo lee. */
export function legacyClosing(copy: string, provider: number, desde: string, hasta: string): Map<number, number> {
  const script = `<?php
error_reporting(0); ini_set('memory_limit', '3G');
$_SERVER['REQUEST_URI']='/'; $_SERVER['HTTP_HOST']='srs.com'; $_SERVER['PHP_SELF']='/index.php'; $_SERVER['REQUEST_METHOD']='POST';
$path='/var/www/srs.com/public'; chdir($path);
foreach (['/config.php','/php/utils/DB_connect.php','/php/utils/SkinCommons.php','/php/utils/RequestUtil.php','/php/utils/GeneralUtils.php','/php/utils/DataTableManager.php','/php/services/UsuarioService.php','/php/services/ContratistaService.php','/php/services/DealerRelService.php','/php/dao/reports/GeneralReportDao.php'] as $f) include_once $path.$f;
$cs = new ContratistaService(); $prov = $cs->getById(${provider}); $prov->empresa = $cs->getById($prov->empresa->getId());
$u = (new UsuarioService())->getUserById(${ADMIN_GENERAL}); $u->empresa = $prov; $u->contratistaOwner = $prov; $u->rol = new Rol(1); $u->contratistas = [$prov];
$_SESSION['usuario'] = serialize($u);
$f = new GeneralReportFilter(); $f->limit = 99999999; $f->idDealerProvider = ${provider}; $f->idDealerIn = ''; $f->fechaDesde = '${desde}'; $f->fechaHasta = '${hasta}';
$f->payedFilter = ''; $f->isAddGenerics = 1; $f->addTtk = 1; $f->excludeCeros = 0; $f->orderBy = '  m.razon_social ';
$by = []; foreach ((new GeneralReportDao())->loadClosing($f) as $o) $by[$o->idDealer] = ($by[$o->idDealer] ?? 0) + (int) round($o->total * 100);
echo json_encode(['db' => DB_DATABASE, 'by' => $by]);`
  const out = execFileSync('docker', ['exec', '-i', 'php-dev-apache', 'php'], { input: script, timeout: LEGACY_TIMEOUT_MS, maxBuffer: 1e7 }).toString()
  const res = JSON.parse(out) as { db: string; by: Record<string, number> }
  if (res.db !== copy) throw new Error(`Legacy usa «${res.db}» y la prueba «${copy}»`)
  return new Map(Object.entries(res.by).map(([id, c]) => [Number(id), c]))
}
