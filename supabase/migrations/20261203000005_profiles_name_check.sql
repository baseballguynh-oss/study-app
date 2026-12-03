-- display_name ends up in email subjects: bound its length and forbid control characters.
alter table public.profiles
  add constraint profiles_display_name_check
  check (display_name is null or (char_length(display_name) <= 60 and display_name !~ '[[:cntrl:]]'));
