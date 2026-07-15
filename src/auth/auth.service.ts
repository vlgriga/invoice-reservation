import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { timingSafeEqual } from 'crypto';

/**
 * Deliberately minimal credential store: a single demo user from environment
 * config. In production this service would be replaced by an OIDC provider /
 * identity service; the JWT guard and token contract would stay the same.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async issueToken(username: string, password: string): Promise<{ accessToken: string }> {
    const expectedUser = this.config.get<string>('auth.demoUser')!;
    const expectedPassword = this.config.get<string>('auth.demoPassword')!;

    if (!safeEquals(username, expectedUser) || !safeEquals(password, expectedPassword)) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid username or password',
      });
    }

    const accessToken = await this.jwtService.signAsync({ sub: username, username });
    return { accessToken };
  }
}

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
