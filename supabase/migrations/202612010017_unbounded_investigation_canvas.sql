alter table public.inv_items
  drop constraint if exists inv_items_x_check,
  drop constraint if exists inv_items_y_check;

alter table public.inv_items
  add constraint inv_items_x_finite_check
    check (x > '-Infinity'::double precision and x < 'Infinity'::double precision),
  add constraint inv_items_y_finite_check
    check (y > '-Infinity'::double precision and y < 'Infinity'::double precision);
