-- Keep only media from an https URL or embedded as an image data URI.

local function is_allowed(src)
  return src:match('^https://[^/]') ~= nil or src:match('^data:image/[a-z+.-]+;base64,') ~= nil
end

function Image(el)
  if is_allowed(el.src) then
    return nil
  end
  return el.caption
end

local function drop_raw_media(el)
  if el.format:match('html') then
    local text = el.text:lower()
    if text:find('src') or text:find('poster') then
      return {}
    end
  end
  return nil
end

RawInline = drop_raw_media
RawBlock = drop_raw_media
