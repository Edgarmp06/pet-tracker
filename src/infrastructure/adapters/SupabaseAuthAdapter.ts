import { getSupabaseClient } from '../config/supabaseClient';
import { IAuthService } from '../../domain/ports/IAuthService';
import { User } from '../../domain/entities/User';

const TIMEOUT_COMPROBAR_SESION_MS = 8000;

// `auth.getSession()` puede intentar refrescar el token contra la red si la
// sesión guardada ha caducado. Si el host no responde (sin llegar a dar un
// error de red explícito), la promesa no se resuelve ni se rechaza nunca:
// el arranque de la app (App.tsx) se queda con el spinner de carga para
// siempre, sin que eso cuente como un crash para Play Console.
function tiempoAgotado(ms: number): Promise<never> {
  return new Promise((_resolve, reject) => {
    setTimeout(
      () => reject(new Error('Tiempo de espera agotado al comprobar la sesión')),
      ms,
    );
  });
}

const toDomainUser = (supabaseUser: {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): User => {
  return new User({
    id: supabaseUser.id,
    email: supabaseUser.email ?? '',
    name:
      typeof supabaseUser.user_metadata?.name === 'string'
        ? (supabaseUser.user_metadata.name as string)
        : undefined,
    isPro: Boolean(supabaseUser.user_metadata?.is_pro),
  });
};

export class SupabaseAuthAdapter implements IAuthService {
  async getCurrentUser(): Promise<User | null> {
    try {
      const { data, error } = await Promise.race([
        getSupabaseClient().auth.getSession(),
        tiempoAgotado(TIMEOUT_COMPROBAR_SESION_MS),
      ]);
      if (error) {
        console.error('Error al recuperar la sesión de Supabase:', error);
        return null;
      }

      const user = data.session?.user;
      return user ? toDomainUser(user) : null;
    } catch (error) {
      console.error('No se pudo comprobar la sesión actual:', error);
      return null;
    }
  }

  async login(email: string, password: string): Promise<User> {
    const { data, error } = await getSupabaseClient().auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.user) {
      // Supabase no distingue entre "no existe" y "contraseña incorrecta"
      // por seguridad; devolvemos el mismo mensaje genérico en ambos casos
      // y nunca creamos una cuenta nueva desde el flujo de login.
      if (error?.message === 'Invalid login credentials') {
        throw new Error('Email o contraseña incorrectos.');
      }
      throw new Error(error?.message || 'No se pudo iniciar sesión.');
    }

    return toDomainUser(data.user);
  }

  async register(email: string, password: string): Promise<User> {
    const { data, error } = await getSupabaseClient().auth.signUp({
      email,
      password,
      options: {
        data: { name: email.split('@')[0], is_pro: false },
      },
    });

    if (error || !data.user) {
      throw new Error(error?.message || 'No se pudo crear la cuenta.');
    }

    return toDomainUser(data.user);
  }

  async logout(): Promise<void> {
    const { error } = await getSupabaseClient().auth.signOut();
    if (error) {
      console.error('Error al cerrar sesión en Supabase:', error);
      throw new Error('No se pudo cerrar sesión. Inténtalo de nuevo.');
    }
  }

  async updateProfile(name: string): Promise<User> {
    const { data, error } = await getSupabaseClient().auth.updateUser({
      data: { name },
    });

    if (error || !data.user) {
      throw new Error(error?.message || 'No se pudo actualizar el perfil.');
    }

    return toDomainUser(data.user);
  }

  async requestPasswordReset(email: string): Promise<void> {
    const { error } = await getSupabaseClient().auth.resetPasswordForEmail(
      email,
    );

    if (error) {
      throw new Error(
        error.message || 'No se pudo enviar el correo de recuperación.',
      );
    }
  }

  async deleteAccount(): Promise<void> {
    // El cliente solo tiene la clave anon: borrar el usuario de verdad
    // requiere la service_role key desde el backend (Edge Function), que
    // no forma parte de este proyecto. Cerramos la sesión local y
    // devolvemos un mensaje claro para que el usuario sepa qué esperar.
    await getSupabaseClient().auth.signOut();
    throw new Error(
      'Tu sesión se ha cerrado en este dispositivo. Para eliminar ' +
        'definitivamente tu cuenta y tus datos de Supabase, escríbenos y lo ' +
        'gestionamos manualmente.',
    );
  }
}
