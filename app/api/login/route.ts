import { NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';


export async function POST(request: Request) {
  try {
    const { email, password} = await request.json();

    if (!email || !password ) {
      return NextResponse.json({ error: 'Missing email or password' }, { status: 400 });
    }

    const connection = await getConnection();

    // Check if email already exists
    const [rows]: any = await connection.query(
      'SELECT id, role, password_hash FROM users WHERE email = ?',
      [email]
    );
      await connection.end();

    if (rows.lenght === 0) {
        return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    const user = rows[0];

    const isValid = await bcrypt.compare(password, user.password_hash);

    if (!isValid) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    const token = jwt.sign(
      { id: user.id, role: user.role },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' }
    );

    const response = NextResponse.json({ success: true, role: user.role });

      response.cookies.set('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 7, // 7 days
      path: '/',
    });

    return response;
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}