import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { resolveJwtAccessSecret } from '../common/jwt-secret.util';
import { PrismaService } from '../prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  fullName: string;
  roles: string[];
  portal?: 'customer' | 'admin';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtAccessSecret(),
    });
  }

  async validate(payload: JwtPayload) {
    if (!payload?.sub) {
      throw new UnauthorizedException('Invalid access token.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        userRoles: {
          select: {
            role: { select: { code: true } },
          },
        },
      },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is inactive or no longer valid.');
    }
    const liveRoles = user.userRoles.map((ur) => ur.role.code);
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roles: liveRoles.length > 0 ? liveRoles : ['customer'],
      portal: payload.portal,
    };
  }
}
