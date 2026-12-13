/**
 * Hand-written to mirror `supabase gen types typescript` for 0001_init.sql.
 * Regenerate after schema changes:
 *   npx supabase gen types typescript --project-id <ref> > src/lib/supabase/database.types.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      ilearn_queue: {
        Row: {report_id:string; user_id:string; connection_id:string; run_at:string; week:number; payload:string|null; state:string; updated_at:string};
        Insert: {report_id:string; user_id:string; connection_id:string; run_at:string; week:number; payload:string; state?:string; updated_at?:string};
        Update: Partial<Database["public"]["Tables"]["ilearn_queue"]["Row"]>;
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          clerk_user_id: string | null;
          email: string | null;
          holiday_mondays: string[];
          calendar_days: Json;
          name_last_first: string;
          name_first_last: string;
          office: string;
          default_verifier: string;
          default_daily_hours: number;
          internship_start_date: string | null;
          target_ojt_hours: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          clerk_user_id?: string | null;
          email?: string | null;
          holiday_mondays?: string[];
          calendar_days?: Json;
          name_last_first?: string;
          name_first_last?: string;
          office?: string;
          default_verifier?: string;
          default_daily_hours?: number;
          internship_start_date?: string | null;
          target_ojt_hours?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["profiles"]["Insert"]>;
        Relationships: [];
      };
      templates: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          original_path: string;
          storage_path: string;
          master_docx_b64: string | null;
          original_docx_b64: string | null;
          schema: Json;
          status: "pending_review" | "confirmed";
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          name?: string;
          original_path: string;
          storage_path: string;
          master_docx_b64?: string | null;
          original_docx_b64?: string | null;
          schema?: Json;
          status?: "pending_review" | "confirmed";
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["templates"]["Insert"]>;
        Relationships: [];
      };
      reports: {
        Row: {
          id: string;
          user_id: string;
          template_id: string | null;
          title: string;
          raw_notes: string;
          structured_data: Json;
          chat_messages: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          template_id?: string | null;
          title?: string;
          raw_notes?: string;
          structured_data?: Json;
          chat_messages?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["reports"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "reports_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "templates";
            referencedColumns: ["id"];
          },
        ];
      };
      admin_settings: {
        Row: {
          id: number;
          default_daily_prompt_limit: number;
          default_max_reports: number | null;
          active_text_model: string;
          active_stt_model: string;
          max_bullets_per_day: number;
          max_chat_messages: number;
          global_rpm_limit: number;
          updated_at: string;
        };
        Insert: {
          id?: number;
          default_daily_prompt_limit?: number;
          default_max_reports?: number | null;
          active_text_model?: string;
          active_stt_model?: string;
          max_bullets_per_day?: number;
          max_chat_messages?: number;
          global_rpm_limit?: number;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["admin_settings"]["Insert"]>;
        Relationships: [];
      };
      ai_provider_settings: {
        Row: { id: number; ai_routing_mode: string; ai_providers_json: Json; updated_at: string };
        Insert: { id: number; ai_routing_mode?: string; ai_providers_json?: Json; updated_at?: string };
        Update: Partial<Database["public"]["Tables"]["ai_provider_settings"]["Insert"]>;
        Relationships: [];
      };
      account_requests: {
        Row: {
          id: string;
          email: string;
          clerk_user_id: string | null;
          full_name: string;
          office: string;
          auth_provider: string;
          status: string;
          notes: string;
          created_at: string;
          reviewed_at: string | null;
        };
        Insert: {
          id?: string;
          email: string;
          clerk_user_id?: string | null;
          full_name?: string;
          office?: string;
          auth_provider?: string;
          status?: string;
          notes?: string;
          created_at?: string;
          reviewed_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["account_requests"]["Insert"]>;
        Relationships: [];
      };
      user_quotas: {
        Row: {
          user_id: string;
          email: string;
          custom_daily_limit: number | null;
          custom_max_reports: number | null;
          is_blocked: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          email?: string;
          custom_daily_limit?: number | null;
          custom_max_reports?: number | null;
          is_blocked?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["user_quotas"]["Insert"]>;
        Relationships: [];
      };
      prompt_usage_logs: {
        Row: {
          id: string;
          user_id: string;
          kind: string;
          model: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          kind?: string;
          model?: string;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["prompt_usage_logs"]["Insert"]>;
        Relationships: [];
      };
      personal_groq_connections: {
        Row: { user_id: string; encrypted_key: string; key_suffix: string; updated_at: string };
        Insert: { user_id: string; encrypted_key: string; key_suffix: string; updated_at?: string };
        Update: Partial<Database["public"]["Tables"]["personal_groq_connections"]["Insert"]>;
        Relationships: [];
      };
      personal_groq_usage: {
        Row: {
          id: string;
          user_id: string;
          kind: "chat_global" | "chat_report" | "generate_report";
          model: string;
          created_at: string;
        };
        Insert: Omit<Database["public"]["Tables"]["personal_groq_usage"]["Row"], "id" | "created_at">;
        Update: Partial<Database["public"]["Tables"]["personal_groq_usage"]["Row"]>;
        Relationships: [];
      };
      workspace_drafts: {
        Row: {
          user_id: string;
          report_id: string | null;
          structured_data: Json;
          chat_messages: Json;
          updated_at: string;
        };
        Insert: {
          user_id?: string;
          report_id?: string | null;
          structured_data?: Json;
          chat_messages?: Json;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["workspace_drafts"]["Insert"]>;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      verify_report_integrity: {
        Args: { p_report_id: string; p_user_id: string };
        Returns: Json | null;
      };
      get_global_rpm_count: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      sync_clerk_profile: {
        Args: {
          p_first_name?: string;
          p_last_name?: string;
        };
        Returns: Database["public"]["Tables"]["profiles"]["Row"];
      };
      get_account_request_status: {
        Args: {
          p_email: string;
        };
        Returns: string;
      };
      submit_intern_account_request: {
        Args: {
          p_email: string;
          p_clerk_user_id?: string | null;
          p_full_name?: string;
          p_office?: string;
          p_auth_provider?: string;
        };
        Returns: string;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type TemplateRow = Database["public"]["Tables"]["templates"]["Row"];
export type ReportRow = Database["public"]["Tables"]["reports"]["Row"];
