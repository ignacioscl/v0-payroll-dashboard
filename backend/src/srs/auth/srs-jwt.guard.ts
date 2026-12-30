import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'

import { IS_PUBLIC_KEY } from '../../commons/decorator/public.decorator'
import { OWN_COMPANY_SCOPE_KEY } from '../../commons/decorator/own-company-scope.decorator'

import { SrsAuthContextService } from './srs-auth-context.service'

/**
 * Valida el JWT EXACTAMENTE como PHP (firebase/php-jwt):
 *   - Header `Authorization: Bearer <token>` (igual que headauth.php)
 *   - HS256 + secret JWT_AUTH (= JWT_SECRET en el .env)
 *   - El payload es { iat, data: { id, codigoInterno, idUsuarioRolrel } }
 *
 * Con el `id` del usuario resuelve provider + tipo (SrsAuthContextService) y lo
 * deja en request.srsContext para filtrar por provider/dealers en cada query.
 *
 * Es el guard global (`APP_GUARD` en SrsAuthModule): toda ruta pide login salvo las marcadas `@Public()` por método.
 */
@Injectable()
export class SrsJwtGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly authContext: SrsAuthContextService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) {
      return true
    }
    const request = ctx.switchToHttp().getRequest()
    const header = (request.headers['authorization'] ?? '') as string
    const token = header.replace('Bearer ', '').trim()
    if (!token) {
      throw new UnauthorizedException('Falta el token (Authorization: Bearer)')
    }

    let payload: any
    try {
      payload = this.jwt.verify(token, {
        secret: this.config.get<string>('jwtSecret'),
        algorithms: ['HS256'],
      })
    } catch {
      throw new UnauthorizedException('Token inválido')
    }

    const data = payload?.data ?? {}
    const idUsuario = Number(data.id)
    if (!idUsuario) {
      throw new UnauthorizedException('Token sin usuario')
    }

    // Provider from JWT user + DB. Optional Admin-only fallback comes from the
    // Next proxy (session cookie → x-srs-dealer-provider), never from query.
    const sessionProvider = Number(request.headers['x-srs-dealer-provider'] ?? 0) || null

    const context = await this.authContext.resolveContext(
      idUsuario,
      data.idUsuarioRolrel ? Number(data.idUsuarioRolrel) : null,
      sessionProvider,
    )
    // Cuenta desactivada (estado 0 o is_inactive 1): no usa PRO aunque guarde su token.
    if (!context.isActive) {
      throw new UnauthorizedException('Inactive user')
    }
    // Las rutas `@OwnCompanyScope()` (Work Orders) resuelven su empresa del token y contestan su propio 403 con el motivo.
    const ownCompanyScope = this.reflector.getAllAndOverride<boolean>(OWN_COMPANY_SCOPE_KEY, [ctx.getHandler(), ctx.getClass()])
    if (!context.idDealerProvider && !ownCompanyScope) {
      throw new UnauthorizedException('No se pudo resolver el provider del usuario')
    }

    request.srsContext = context
    return true
  }
}
