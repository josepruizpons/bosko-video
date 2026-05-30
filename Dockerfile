FROM amazonlinux:2 AS ffmpeg-build

# Instalar herramientas
RUN yum install -y curl tar xz

# Descargar y descomprimir ffmpeg
RUN mkdir -p /ffmpeg \
    && curl -L https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz \
    | tar -xJ -C /ffmpeg --strip-components=1

# Stage de compilación TypeScript
FROM public.ecr.aws/lambda/nodejs:20 AS ts-build
WORKDIR /build
COPY package*.json tsconfig.json ./
RUN npm install
COPY handler.ts ./
RUN npx tsc

# Imagen final
FROM public.ecr.aws/lambda/nodejs:20
COPY --from=ffmpeg-build /ffmpeg/ffmpeg /opt/bin/ffmpeg
COPY --from=ffmpeg-build /ffmpeg/ffprobe /opt/bin/ffprobe

# Crear directorio de trabajo
WORKDIR /var/task

# Solo dependencias de runtime
COPY package*.json ./
RUN npm install --omit=dev --omit=optional

# Copiar el JS compilado
COPY --from=ts-build /build/dist/ ./

# Handler
CMD ["handler.lambdaHandler"]
