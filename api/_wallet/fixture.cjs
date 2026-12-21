const fs = require("node:fs");
module.exports = async function setup(db, p, rid) {
  await db.exec(`
 create role anon;create role authenticated;create role service_role bypassrls;
 create table admin_users(user_id uuid);
 create table riviera_jugadores(id uuid primary key,nombre text,categoria text,genero text,estado text,visible_publico boolean,suma_ranking boolean, email text,telefono text,pais_codigo text,organizador_id uuid,nivel text,foto_url text);
 create table riviera_official_player_identity(official_player_key uuid primary key,canonical_riviera_jugador_id uuid,riviera_id text);
 create table riviera_official_player_profile_link(riviera_jugador_id uuid,official_player_key uuid);
 create table coach_student_account_links(jugador_id uuid,auth_user_id uuid,is_active boolean);
 create table jugador_stats(jugador_id uuid,victorias int,derrotas int,empates int);
 create table users(id uuid primary key,name text);
 create table organizador_game_modes(organizador_id uuid primary key);
 create function is_student_only_account(uuid) returns boolean language sql as $$select false$$;
 create function get_organizador_display_name(uuid) returns text language sql as $$select name from users where id=$1$$;
 create table riviera_official_player_totals(official_player_key uuid,updated_at timestamptz);
 create function get_public_career_jugador_ids(uuid) returns setof uuid language sql as $$select $1$$;
 create function riviera_list_participaciones_for_jugador_ids(uuid[],int) returns table(metadata jsonb,evento_nombre text,tipo_evento text,resultado text,sets_favor int,sets_contra int) language sql as $$select jsonb_build_object('organizador_id',id,'partidos_ganados',1,'partidos_perdidos',1),'Evento'::text,'reta'::text,null::text,0,0 from users where name like 'Club %'$$;
 create function riviera_ranking_posicion_jugador_por_organizador(uuid,uuid,text,text) returns table(posicion int,puntos int) language sql as $$select 3,500 from users where id=$1 and name<>'Club 1'$$;
 create function riviera_official_display_puntos_for_jugador(uuid) returns int language sql as $$select 920$$;
 create function riviera_ranking_posicion_sitio_oficial_global(uuid,text,text) returns int language sql as $$select 12$$;
 insert into users select gen_random_uuid(),'Club '||n from generate_series(1,8)n;
 insert into riviera_jugadores values('${p}','Perfil','open','F','activo',true,true,' Perfil@example.org ','+52 (55) 0000-0000','MX',null,'avanzado',null);
 alter table riviera_jugadores add column rating_fiabilidad numeric;
 insert into admin_users values('${p}');
 insert into users values(gen_random_uuid(),'Visita');
 insert into organizador_game_modes select id from users;
 insert into jugador_stats values('${p}',14,6,1);
 insert into riviera_official_player_identity values(gen_random_uuid(),'${p}','${rid}');
 `);
  for (const file of [
    "0183_riviera_id_wallet",
    "0184_wallet_player_photo",
    "0188_wallet_global",
    "0189_wallet_network",
  ])
    await db.exec(
      fs.readFileSync("supabase/migrations/" + file + ".sql", "utf8"),
    );
};
