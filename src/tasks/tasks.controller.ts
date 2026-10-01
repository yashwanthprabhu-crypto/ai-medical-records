import { Controller,Param, ValidationPipe, Get, Post, Body, Delete, Patch, ParseIntPipe } from '@nestjs/common';
import { TasksService } from './tasks.service.js';
import { CreateTaskDto } from './dto/create-task.dto.js';
import {UpdateTaskDto} from './dto/update-task.dto.js';
import { UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { UseInterceptors, UseFilters } from '@nestjs/common';
import { LoggingInterceptor } from '../interceptors/logging.interceptor.js';
import { ResponseTransformInterceptor } from '../interceptors/response.interceptor.js';
import { HttpExceptionFilter } from '../filters/http-exception.filter.js';

@UseGuards(AuthGuard)
@UseInterceptors(LoggingInterceptor, ResponseTransformInterceptor)
@UseFilters(HttpExceptionFilter)
@Controller('tasks')
export class TasksController {

    constructor(private readonly tasksService: TasksService) {}

    @Get()
    getTasks() {
        return this.tasksService.getTasks();
    }

    @Get(':id')
    getTaskById(
        @Param('id', ParseIntPipe) id: number) {
        return this.tasksService.getTaskById(id);
    }

    @Post()
    createTask(@Body(new ValidationPipe()) dto: CreateTaskDto) {
        return this.tasksService.createTask(dto);
    }

    @Patch(':id')
    updateTask(
        @Param('id', ParseIntPipe) id:number,
        @Body(new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
        }))
         dto: UpdateTaskDto
    ) {
        return this.tasksService.updateTask(id, dto);
    }

    @Delete(':id')
    deleteTask(@Param('id', ParseIntPipe) id: number) {
        return this.tasksService.deleteTask(id);
    }
}