# One Dockerfile for every service:  docker build --build-arg SERVICE=trip-service .
FROM maven:3.9-eclipse-temurin-21 AS build
ARG SERVICE
WORKDIR /src
# Resolve dependencies in their own layer so code changes do not re-download the world.
COPY pom.xml .
COPY common/pom.xml common/
COPY location-service/pom.xml location-service/
COPY pricing-service/pom.xml pricing-service/
COPY matching-service/pom.xml matching-service/
COPY trip-service/pom.xml trip-service/
RUN mvn -q -B dependency:go-offline -pl ${SERVICE} -am || true
COPY . .
RUN mvn -q -B package -DskipTests -pl ${SERVICE} -am

FROM eclipse-temurin:21-jre
ARG SERVICE
RUN useradd --system --uid 10001 app
COPY --from=build /src/${SERVICE}/target/${SERVICE}-1.0.0-SNAPSHOT.jar /app/app.jar
USER app
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=65", "-jar", "/app/app.jar"]
