export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export interface Database {
  __InternalSupabase: {
    PostgrestVersion: '12';
  };
  public: {
    Tables: {
      [key: string]: {
        Row: Record<string, any>;
        Insert: Record<string, any>;
        Update: Record<string, any>;
        Relationships: [];
      };
      commerces: {
        Row: {
          id: string;
          user_id: string;
          nom: string;
          adresse: string | null;
          telephone: string | null;
          email: string | null;
          logo_url: string | null;
          latitude: number | null;
          longitude: number | null;
          rayon_geo: number;
          actif: boolean;
          plan: string | null;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          stripe_price_id: string | null;
          onboarding_purchased: boolean | null;
          scanners_count: number | null;
          sms_credits: number | null;
          trial_ends_at: string | null;
          billing_status: string | null;
          billing_interval: string | null;
          billing_commitment: string | null;
          billing_current_period_end: string | null;
          billing_cancel_at_period_end: boolean;
          billing_cancel_at: string | null;
          billing_canceled_at: string | null;
          billing_access_ends_at: string | null;
          onboarding_completed: boolean | null;
          review_auto_enabled: boolean | null;
          sms_review_enabled: boolean | null;
          partner_id: string | null;
          white_label_enabled: boolean | null;
          plan_override: string | null;
          dashboard_tour_seen: boolean | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<Database['public']['Tables']['commerces']['Row']> & {
          user_id: string;
          nom: string;
          id?: string;
          rayon_geo?: number;
          actif?: boolean;
        };
        Update: Partial<Database['public']['Tables']['commerces']['Row']>;
        Relationships: [];
      };
      cartes: {
        Row: {
          id: string;
          commerce_id: string;
          nom: string;
          description: string | null;
          type: 'points' | 'tampons';
          tampons_total: number;
          points_par_euro: number;
          points_recompense: number;
          recompense_description: string | null;
          couleur_fond: string;
          couleur_texte: string;
          couleur_accent: string;
          message_geo: string;
          logo_url: string | null;
          strip_url: string | null;
          strip_position: string | null;
          tampon_icon_url: string | null;
          barcode_type: string;
          label_client: string;
          couleur_fond_2: string | null;
          gradient_angle: number | null;
          pattern_type: string | null;
          tampon_emoji: string | null;
          police: string | null;
          police_taille: number | null;
          police_gras: boolean | null;
          texte_alignement: string | null;
          strip_plein_largeur: boolean | null;
          welcome_message: string | null;
          success_message: string | null;
          rewards_multi_enabled: boolean | null;
          rewards_config: Json | null;
          vip_tiers: Json | null;
          strip_layout: string | null;
          review_reward_enabled: boolean | null;
          review_reward_value: number | null;
          google_maps_url: string | null;
          branding_powered_by_enabled: boolean | null;
          push_icon_bg_color: string | null;
          birthday_auto_enabled: boolean | null;
          birthday_reward_value: number | null;
          birthday_push_title: string | null;
          birthday_push_message: string | null;
          pass_type_id: string | null;
          qr_code_url: string | null;
          actif: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['cartes']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
          tampons_total?: number;
          points_par_euro?: number;
          points_recompense?: number;
          couleur_fond?: string;
          couleur_texte?: string;
          couleur_accent?: string;
          message_geo?: string;
          actif?: boolean;
        };
        Update: Partial<Database['public']['Tables']['cartes']['Insert']>;
        Relationships: [];
      };
      clients: {
        Row: {
          id: string;
          carte_id: string;
          commerce_id: string;
          nom: string | null;
          telephone: string | null;
          telephone_e164: string | null;
          email: string | null;
          date_naissance: string | null;
          points_actuels: number;
          tampons_actuels: number;
          recompenses_obtenues: number;
          apple_pass_serial: string | null;
          google_pass_id: string | null;
          fcm_token: string | null;
          push_enabled: boolean;
          derniere_visite: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['clients']['Row'], 'id' | 'created_at' | 'updated_at' | 'telephone_e164'> & {
          id?: string;
          telephone_e164?: string | null;
          points_actuels?: number;
          tampons_actuels?: number;
          recompenses_obtenues?: number;
          push_enabled?: boolean;
        };
        Update: Partial<Database['public']['Tables']['clients']['Insert']>;
        Relationships: [];
      };
      widget_configs: {
        Row: {
          id: string;
          commerce_id: string;
          public_key: string;
          enabled: boolean;
          allowed_origins: string[];
          portal_url: string | null;
          theme: Json;
          display_options: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          commerce_id: string;
          id?: string;
          public_key?: string;
          enabled?: boolean;
          allowed_origins?: string[];
          portal_url?: string | null;
          theme?: Json;
          display_options?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['widget_configs']['Insert']>;
        Relationships: [];
      };
      widget_auth_challenges: {
        Row: {
          id: string;
          widget_config_id: string;
          phone_e164: string;
          phone_hash: string;
          ip_hash: string;
          otp_hash: string | null;
          delivery_status: 'pending' | 'sent' | 'ignored' | 'failed';
          attempts: number;
          expires_at: string;
          consumed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          widget_config_id: string;
          phone_e164: string;
          phone_hash: string;
          ip_hash: string;
          expires_at: string;
          created_at?: string;
          delivery_status?: Database['public']['Tables']['widget_auth_challenges']['Row']['delivery_status'];
          attempts?: number;
          otp_hash?: string | null;
          consumed_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['widget_auth_challenges']['Insert']>;
        Relationships: [];
      };
      widget_sessions: {
        Row: {
          id: string;
          widget_config_id: string;
          phone_e164: string;
          token_hash: string;
          expires_at: string;
          revoked_at: string | null;
          last_seen_at: string;
          created_at: string;
        };
        Insert: {
          widget_config_id: string;
          phone_e164: string;
          token_hash: string;
          expires_at: string;
          id?: string;
          revoked_at?: string | null;
          created_at?: string;
          last_seen_at?: string;
        };
        Update: Partial<Database['public']['Tables']['widget_sessions']['Insert']>;
        Relationships: [];
      };
      web_push_subscriptions: {
        Row: {
          id: string;
          client_id: string;
          carte_id: string;
          commerce_id: string;
          point_vente_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          enabled: boolean;
          last_success_at: string | null;
          last_error_at: string | null;
          last_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['web_push_subscriptions']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
          enabled?: boolean;
          last_success_at?: string | null;
          last_error_at?: string | null;
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['web_push_subscriptions']['Insert']>;
        Relationships: [];
      };
      transactions: {
        Row: {
          id: string;
          client_id: string;
          commerce_id: string;
          type: 'ajout_points' | 'ajout_tampon' | 'recompense' | 'reset';
          valeur: number;
          points_avant: number | null;
          points_apres: number | null;
          note: string | null;
          created_at: string;
        };
        Insert: Omit<Database['public']['Tables']['transactions']['Row'], 'id' | 'created_at'> & {
          id?: string;
        };
        Update: never;
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          commerce_id: string;
          point_vente_id: string;
          titre: string;
          message: string;
          type: string;
          nb_destinataires: number;
          nb_delivrees: number;
          /** Groupe visé ; null quand le message est pour tout le monde. */
          groupe: string | null;
          destinataires: string[] | null;
          created_at: string;
        };
        Insert: Omit<Database['public']['Tables']['notifications']['Row'], 'id' | 'created_at' | 'groupe' | 'destinataires'> & {
          groupe?: string | null;
          destinataires?: string[] | null;
          id?: string;
          type?: string;
          nb_destinataires?: number;
          nb_delivrees?: number;
        };
        Update: Partial<Pick<Database['public']['Tables']['notifications']['Row'], 'nb_delivrees'>>;
        Relationships: [];
      };
      apple_pass_registrations: {
        Row: {
          id: string;
          client_id: string;
          device_library_identifier: string;
          pass_type_identifier: string;
          push_token: string;
          created_at: string;
          updated_at: string;
        };
        Insert: Omit<Database['public']['Tables']['apple_pass_registrations']['Row'], 'id' | 'created_at' | 'updated_at'> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['apple_pass_registrations']['Insert']>;
        Relationships: [];
      };
      birthday_rewards: {
        Row: {
          id: string;
          client_id: string;
          carte_id: string;
          birth_year: number;
          reward_value: number;
          sent_at: string;
          created_at: string;
        };
        Insert: Omit<Database['public']['Tables']['birthday_rewards']['Row'], 'id' | 'sent_at' | 'created_at'> & {
          id?: string;
          sent_at?: string;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['birthday_rewards']['Insert']>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      [key: string]: {
        Args: Record<string, any>;
        Returns: any;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
